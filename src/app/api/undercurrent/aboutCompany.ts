// Is this story about the company we are about to file it under?
// The wire tags a story with every ticker it touches, so «Bitmine stops buying Ethereum» arrives tagged MSTR
// and «2 AI stocks to buy» (an Amazon piece) arrives tagged MU. The feed keeps one story per ticker and sets it
// next to THAT ticker's options data, so the headline or summary has to name the company.
import { isAboutTicker, newsNamesFor } from '@/lib/news/company';
import type { NewsItem } from './shared';

/** Headline names missing from the shared table (src/lib/app/tickerNames), or written differently there. */
const NAMES: Record<string, string[]> = {
  MRNA: ['Moderna'], F: ['Ford'], GM: ['General Motors', 'GM'], RIVN: ['Rivian'], LCID: ['Lucid'], LYFT: ['Lyft'],
  DASH: ['DoorDash'], SQ: ['Block, Inc', 'Cash App'], SNAP: ['Snap', 'Snapchat'], PINS: ['Pinterest'], BABA: ['Alibaba'],
  NIO: ['Nio'], JD: ['JD.com'], PDD: ['PDD', 'Pinduoduo', 'Temu'], GME: ['GameStop'], AMC: ['AMC'], CVNA: ['Carvana'],
  DKNG: ['DraftKings'], CELH: ['Celsius'], ANET: ['Arista'], IBM: ['IBM'], CSCO: ['Cisco'], T: ['AT&T'], VZ: ['Verizon'],
  CMCSA: ['Comcast'], AXP: ['American Express', 'Amex'], NOC: ['Northrop'], FDX: ['FedEx'], DAL: ['Delta'],
  UAL: ['United Airlines'], AAL: ['American Airlines'], SQQQ: ['Nasdaq'], SMCI: ['Super Micro'], BAC: ['BofA'],
  TSM: ['Taiwan Semiconductor'], UNH: ['United Health'], KO: ['Coke'], PEP: ['Pepsi'], MCD: ['McDonald'],
  OXY: ['Oxy'], PANW: ['Palo Alto'], CRM: ['Slack'], GE: ['General Electric', 'GE'], RTX: ['Raytheon'], DIA: ['Dow Jones'],
  SPY: ['S&P'], IWM: ['Small-Cap', 'Small Cap'],
};

export function isAboutCompany(item: Pick<NewsItem, 'title' | 'description'>, ticker: string): boolean {
  // «Price Target» in a title-case headline is not the retailer
  const text = `${item.title || ''} . ${item.description || ''}`.replace(/price targets?/gi, ' ');
  const names = [...newsNamesFor(ticker).titleNames, ...(NAMES[ticker] ?? [])];
  if (!names.length) return true; // no name to look for — cannot judge, keep the wire's tag
  // MSTR renamed itself «Strategy», an ordinary headline word («Ethereum Strategy»): require its own context
  if (ticker === 'MSTR' && !/bitcoin|saylor|microstrategy|\bMSTR\b/i.test(text)) return false;
  return isAboutTicker(text, ticker, names);
}
