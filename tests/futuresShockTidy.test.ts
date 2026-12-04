import assert from 'node:assert/strict';
import { tidyText } from '../src/lib/futuresShock/event';
assert.equal(tidyText('VIX VIX 21.07 (+14.14%), 미 10년물 미 10년물 5.08% 수준'), 'VIX 21.07 (+14.14%), 미 10년물 5.08% 수준');
assert.equal(tidyText('개장 직후 NQ가 NQ 27,050 부근에서'), '개장 직후 NQ가 27,050 부근에서');
assert.equal(tidyText('Nasdaq futures at NQ 27,086.25 with ES -0.90%'), 'Nasdaq futures at NQ 27,086.25 with ES -0.90%');
assert.equal(tidyText('VIXは VIX 21.07'), 'VIXは 21.07');
assert.equal(tidyText('VIX at VIX 21.07'), 'VIX at 21.07');
console.log('futuresShockTidy ok');
