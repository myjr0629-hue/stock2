// 모든 검사 뒤에만 쓴다. Lua 실행 중 다른 요청이 끼어들 수 없다.
// 공유 전 예약도 이 등록을 사용한다. 이미 있는 토큰(완료 확인·응답 유실 재시도)은 한도 검사·차감 전에 'exists'로 끝낸다.
// 이미 있는 토큰은 받는 기한만 «지금부터 ttl»로 늘린다 — 기기는 잡아 둔 토큰을 최대 6일 뒤에 공유하므로, 늘리지 않으면 친구가 받는 날 이미 만료된다(2026-12-25).
//   코드가 배정된 토큰은 그대로, 처음 잡은 때부터 ttl 의 두 배를 넘기지 않는다(재요청으로 끝없이 늘리지 못하게).
// 한도 키는 공유한 날짜 키다. 그 날짜로 최대 48시간+하루 뒤까지 등록되므로 4일 보관한다(만료로 셈이 0이 되는 일 없음).
exports.ISSUE_LUA = `
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local raw = redis.call('GET',KEYS[1])
if raw then
  local t = cjson.decode(raw)
  if not t.code then
    local until_ = now+ttl*1000
    local last = (t.first or (t.expires-ttl*1000))+2*ttl*1000
    if until_ > last then until_ = last end
    if until_ > t.expires then
      t.first = t.first or (t.expires-ttl*1000)
      t.expires = until_
      redis.call('SET',KEYS[1],cjson.encode(t),'EX',math.floor((until_-now)/1000)+86400)
    end
  end
  return 'exists'
end
for i=2,#KEYS do
  local n = tonumber(redis.call('GET',KEYS[i]) or '0')
  if not n or n < 0 or n ~= math.floor(n) then return 'invalid' end
  if n >= tonumber(ARGV[i+1]) then return 'cap' end
end
redis.call('SET',KEYS[1],cjson.encode({expires=now+ttl*1000,first=now}), 'EX',ttl+86400)
for i=2,#KEYS do redis.call('INCR',KEYS[i]); redis.call('EXPIRE',KEYS[i],345600) end
return 'issued'
`;

exports.CLAIM_LUA = `
local now = tonumber(ARGV[1])
local raw = redis.call('GET',KEYS[1])
if not raw then return {'expired'} end
local t = cjson.decode(raw)
if t.expires <= now then return {'expired'} end
if t.code then
  if t.os ~= ARGV[2] or t.recipient ~= ARGV[3] or t.account ~= ARGV[7] then return {'taken'} end
  if t.codeExpires <= now then return {'expired'} end
  return {'again',t.code}
end
for i=5,#KEYS do if redis.call('EXISTS',KEYS[i]) == 1 then return {'recipient'} end end
local count = tonumber(redis.call('GET',KEYS[3]) or '0')
if not count or count < 0 or count ~= math.floor(count) then return {'invalid'} end
if count >= tonumber(ARGV[4]) then return {'cap'} end
local ledgerType = redis.call('TYPE',KEYS[4]).ok
if ledgerType ~= 'none' and ledgerType ~= 'hash' then return {'invalid'} end
local batches = redis.call('ZRANGEBYSCORE',KEYS[2],now+1,'+inf')
for _,batch in ipairs(batches) do
  local metaRaw = redis.call('GET',ARGV[6]..':batch:'..batch)
  if metaRaw then
    local m = cjson.decode(metaRaw)
    if m.os == ARGV[2] and m.expiresAt > now then
      local pool = ARGV[6]..':pool:'..ARGV[2]..':'..batch
      local code = redis.call('LINDEX',pool,0)
      if code then
        local valid = (ARGV[2]=='ios' and #code==18) or (ARGV[2]=='android' and #code==23)
        if not valid or string.find(code,'[^A-Z0-9]') then return {'invalid'} end
        t.code=code; t.codeExpires=m.expiresAt; t.os=ARGV[2]; t.recipient=ARGV[3]; t.account=ARGV[7]
        redis.call('LPOP',pool)
        redis.call('SET',KEYS[1],cjson.encode(t),'KEEPTTL')
        redis.call('INCR',KEYS[3]); redis.call('EXPIRE',KEYS[3],172800)
        for i=5,#KEYS do redis.call('SET',KEYS[i],'1','EX',34560000) end
        redis.call('HSET',KEYS[4],ARGV[5],cjson.encode({at=now,os=ARGV[2],tokenHash=ARGV[5],last4=string.sub(code,-4)}))
        return {'new',code}
      end
    end
  end
end
return {'empty'}
`;

// 재적재·같은 코드의 다른 묶음 편입을 먼저 전부 검사한다(오류 때 부분 적재 없음).
exports.LOAD_LUA = `
if redis.call('EXISTS',KEYS[1]) == 1 then return 'batch_exists' end
for i=2,4 do
  local kind=redis.call('TYPE',KEYS[i]).ok
  local expected=({'zset','list','set'})[i-1]
  if kind ~= 'none' and kind ~= expected then return 'invalid' end
end
for i=4,#ARGV do
  if redis.call('SISMEMBER',KEYS[4],ARGV[i]) == 1 then return 'duplicate' end
  if redis.call('SISMEMBER',KEYS[5],ARGV[i]) == 1 or redis.call('SISMEMBER',KEYS[6],ARGV[i]) == 1 or redis.call('HEXISTS',KEYS[7],ARGV[i]) == 1 then return 'overlap' end
end
redis.call('SET',KEYS[1],ARGV[1])
redis.call('ZADD',KEYS[2],ARGV[2],ARGV[3])
for i=4,#ARGV do redis.call('RPUSH',KEYS[3],ARGV[i]); redis.call('SADD',KEYS[4],ARGV[i]) end
return 'loaded'
`;

// 발송 전 두 수신 OS의 유효 재고·일 한도만 읽는다. 예약·차감·식별자 반환 없음.
exports.AVAILABLE_LUA = `
local now = tonumber(ARGV[1])
for i=1,2 do
  local os = ({'ios','android'})[i]
  local count = tonumber(redis.call('GET',KEYS[i+2]) or '0')
  if not count or count < 0 or count ~= math.floor(count) or count >= tonumber(ARGV[i+2]) then return 0 end
  local found = false
  local batches = redis.call('ZRANGEBYSCORE',KEYS[i],now+1,'+inf')
  for _,batch in ipairs(batches) do
    local raw = redis.call('GET',ARGV[2]..':batch:'..batch)
    if raw then
      local m = cjson.decode(raw)
      if m.os == os and m.expiresAt > now then
        local code = redis.call('LINDEX',ARGV[2]..':pool:'..os..':'..batch,0)
        if code then
          local valid = (os=='ios' and #code==18) or (os=='android' and #code==23)
          if valid and not string.find(code,'[^A-Z0-9]') then found = true; break end
        end
      end
    end
  end
  if not found then return 0 end
end
return 1
`;

// 공개 캠페인 배정(src/lib/giftShare/campaign.ts). 선물 CLAIM_LUA 와 같은 재고 풀을 같은 LPOP 으로 꺼낸다 — EVAL 단위 직렬이라 이중 배정 없음.
// KEYS: 1 스위치 · 2 batches:<os> · 3 캠페인 하루 셈 · 4 캠페인 전체 셈 · 5 IP 하루 셈 · 6 선물 장부(ledger) · 7 채널(from) 하루 해시
//       8 캠페인 기기 배정 · 9 수신 기기 표지 · [10 캠페인 계정 배정 · 11 수신 계정 표지]
// ARGV: 1 now · 2 os · 3 마감 · 4 하루 상한 · 5 전체 상한 · 6 IP 상한 · 7 선물 몫(reserve) · 8 접두 · 9 from · 10 장부 필드 · 11 캠페인 id
// 순서: 기존 배정 복구 → 수신 이력 → 스위치·마감 → 전체 상한 → 재고(0 = empty · 선물 몫 이하 = reserve) → 하루 상한 → IP 상한.
// 새 배정 쓰기는 검사가 전부 끝난 뒤에만. 복구·수신 이력 단계는 기기·계정 표지를 서로 묶는 쓰기만 한다(재고·상한 무변경).
exports.CAMPAIGN_LUA = `
local now = tonumber(ARGV[1])
local os = ARGV[2]
for i=8,#KEYS,2 do
  local raw = redis.call('GET',KEYS[i])
  if raw then
    local c = cjson.decode(raw)
    -- 기기·계정 중 하나라도 기록이 있으면 나머지 표지도 묶는다(익명으로 받은 뒤 로그인 → 그 계정의 다른 기기 새 배정 차단).
    for j=9,#KEYS,2 do redis.call('SET',KEYS[j],'1','EX',34560000) end
    if c.os ~= os or c.exp <= now then return {'recipient'} end
    for j=8,#KEYS,2 do if redis.call('EXISTS',KEYS[j]) == 0 then redis.call('SET',KEYS[j],raw,'EX',34560000) end end
    return {'again',c.code}
  end
end
for i=9,#KEYS,2 do
  if redis.call('EXISTS',KEYS[i]) == 1 then
    for j=9,#KEYS,2 do redis.call('SET',KEYS[j],'1','EX',34560000) end
    return {'recipient'}
  end
end
if redis.call('GET',KEYS[1]) ~= '1' or now >= tonumber(ARGV[3]) then return {'off'} end
local day = tonumber(redis.call('GET',KEYS[3]) or '0')
local total = tonumber(redis.call('GET',KEYS[4]) or '0')
local ip = tonumber(redis.call('GET',KEYS[5]) or '0')
if not day or not total or not ip or day < 0 or total < 0 or ip < 0 or day ~= math.floor(day) or total ~= math.floor(total) or ip ~= math.floor(ip) then return {'invalid'} end
if total >= tonumber(ARGV[5]) then return {'total'} end
local ledgerType = redis.call('TYPE',KEYS[6]).ok
if ledgerType ~= 'none' and ledgerType ~= 'hash' then return {'invalid'} end
local fromType = redis.call('TYPE',KEYS[7]).ok
if fromType ~= 'none' and fromType ~= 'hash' then return {'invalid'} end
local remaining = 0
local pick = false
local pickExp = 0
local batches = redis.call('ZRANGEBYSCORE',KEYS[2],now+1,'+inf')
for _,batch in ipairs(batches) do
  local metaRaw = redis.call('GET',ARGV[8]..':batch:'..batch)
  if metaRaw then
    local m = cjson.decode(metaRaw)
    if m.os == os and m.expiresAt > now then
      local pool = ARGV[8]..':pool:'..os..':'..batch
      local n = redis.call('LLEN',pool)
      if n > 0 then
        remaining = remaining + n
        if not pick then pick = pool; pickExp = m.expiresAt end
      end
    end
  end
end
if not pick then return {'empty'} end
if remaining <= tonumber(ARGV[7]) then return {'reserve'} end
if day >= tonumber(ARGV[4]) then return {'cap'} end
if ip >= tonumber(ARGV[6]) then return {'ip'} end
local code = redis.call('LINDEX',pick,0)
local valid = (os=='ios' and #code==18) or (os=='android' and #code==23)
if not valid or string.find(code,'[^A-Z0-9]') then return {'invalid'} end
redis.call('LPOP',pick)
local rec = cjson.encode({code=code,os=os,exp=pickExp,at=now})
for i=8,#KEYS,2 do redis.call('SET',KEYS[i],rec,'EX',34560000) end
for i=9,#KEYS,2 do redis.call('SET',KEYS[i],'1','EX',34560000) end
redis.call('INCR',KEYS[3]); redis.call('EXPIRE',KEYS[3],172800)
redis.call('INCR',KEYS[4]); redis.call('EXPIRE',KEYS[4],34560000)
redis.call('INCR',KEYS[5]); redis.call('EXPIRE',KEYS[5],172800)
redis.call('HINCRBY',KEYS[7],ARGV[9]..'|'..os,1); redis.call('EXPIRE',KEYS[7],3456000)
redis.call('HSET',KEYS[6],ARGV[10],cjson.encode({at=now,os=os,campaign=ARGV[11],last4=string.sub(code,-4)}))
return {'new',code}
`;
