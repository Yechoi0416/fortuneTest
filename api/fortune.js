// 사주 운세 중계 서버
// API 키는 여기에 적지 않습니다. Vercel의 Environment Variables에 ANTHROPIC_API_KEY로 넣습니다.
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const PER_PERSON = 10;   // 같은 인터넷 주소에서 하루에 부를 수 있는 횟수
const PER_DAY = 150;     // 전체 하루 횟수 (서버가 새로 켜지면 다시 셉니다)

const S = '甲乙丙丁戊己庚辛壬癸', B = '子丑寅卯辰巳午未申酉戌亥';
const SK = '갑을병정무기경신임계', BK = '자축인묘진사오미신유술해';
const EL = ['나무', '불', '흙', '쇠', '물'], BEL = [4, 2, 0, 0, 2, 1, 1, 2, 3, 3, 2, 4];
const GOD = [['비견', '겁재'], ['식신', '상관'], ['편재', '정재'], ['편관', '정관'], ['편인', '정인']];

const kstDate = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
function dayPillar(date) {
  const k = (Date.parse(date + 'T00:00:00Z') / 864e5 + 2440588 + 49) % 60;
  return S[k % 10] + B[k % 12];
}
function parse(p) {
  if (typeof p !== 'string' || p.length !== 2) return null;
  const s = S.indexOf(p[0]), b = B.indexOf(p[1]);
  return s < 0 || b < 0 || s % 2 !== b % 2 ? null : { s, b, ko: SK[s] + BK[b] };
}
// 풀이의 뼈대는 Claude가 아니라 코드로 계산합니다.
function facts(pillars, today) {
  const me = pillars[2], t = parse(today), known = pillars.filter(Boolean);
  const count = [0, 0, 0, 0, 0];
  known.forEach(p => { count[p.s >> 1]++; count[BEL[p.b]]++; });
  const god = GOD[((t.s >> 1) - (me.s >> 1) + 5) % 5][t.s % 2 === me.s % 2 ? 0 : 1];
  const d = (t.b - me.b + 12) % 12;
  const rel = d === 6 ? '충(부딪히며 변화가 생김)' : (t.b + me.b) % 12 === 1 ? '육합(잘 어울림)'
    : d === 4 || d === 8 ? '반합(서로 도움)' : d === 0 ? '같은 지지(기운이 겹침)' : '특별한 관계 없음';
  const name = ['연주', '월주', '일주', '시주'];
  return [
    '사주: ' + pillars.map((p, i) => name[i] + ' ' + (p ? p.ko : '모름')).join(', '),
    '타고난 중심 기운(일간): ' + SK[me.s] + ', ' + EL[me.s >> 1],
    '오행 개수: ' + EL.map((e, i) => e + ' ' + count[i]).join(', '),
    '오늘의 일진: ' + t.ko + ' (' + EL[t.s >> 1] + ', ' + EL[BEL[t.b]] + ')',
    '일간에서 본 오늘 천간의 십성: ' + god,
    '일지와 오늘 지지의 관계: ' + rel,
  ].join('\n');
}

const GUIDE = `당신은 다정한 운세 카드 작가입니다. 아래에 이미 계산된 사주 정보만 근거로 오늘의 운세를 씁니다.
- 간지, 오행, 십성을 다시 계산하거나 고치지 마세요.
- 모두 해요체로, 짧고 따뜻하고 구체적으로 써요.
- 한자와 어려운 명리 용어는 쓰지 말고 쉬운 말로 풀어요.
- 시주가 모름이면 시각 이야기는 꺼내지 않아요.
- 겁주는 말, 사고·질병·죽음·이별 예고, 투자나 치료 조언, 단정적인 예언은 쓰지 않아요.
- 조심할 점이 있으면 "~해 보면 좋아요"처럼 부드럽게 말해요.
keyword: 오늘을 나타내는 두세 글자 낱말
message: 오늘의 흐름 2~3문장, 120자 안팎
tip: 오늘 바로 해 볼 수 있는 작은 행동 한 문장, 40자 안팎`;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['keyword', 'message', 'tip'],
  properties: { keyword: { type: 'string' }, message: { type: 'string' }, tip: { type: 'string' } },
};

let day = '', total = 0, people = new Map();
function limited(ip, today) {
  if (day !== today) { day = today; total = 0; people = new Map(); }
  const n = people.get(ip) || 0;
  if (total >= PER_DAY || n >= PER_PERSON) return true;
  total++; people.set(ip, n + 1); return false;
}

// 우리 페이지에서 온 요청만 받습니다. ALLOWED_ORIGIN에 포춘쿠키 주소를 넣으면 그곳도 허용됩니다.
function originOK(req, res) {
  const o = req.headers.origin;
  if (!o) return false;
  const allowed = (process.env.ALLOWED_ORIGIN || '').split(',').map(x => x.trim().replace(/\/$/, '').toLowerCase()).filter(Boolean);
  let same = false; try { same = new URL(o).host === req.headers.host; } catch (e) {}
  if (!same && !allowed.includes(o.toLowerCase())) return false;
  res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return true;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const fail = (code, error, message) => res.status(code).json({ ok: false, error, message });
  if (req.method === 'GET') return res.status(200).json({ ok: true, key: !!process.env.ANTHROPIC_API_KEY, model: MODEL, today: kstDate() });
  const ok = originOK(req, res);
  if (req.method === 'OPTIONS') return res.status(ok ? 204 : 403).end();
  if (req.method !== 'POST') return fail(405, 'method', '지원하지 않는 요청이에요.');
  if (!ok) return fail(403, 'origin', '허용되지 않은 페이지에서 온 요청이에요.');

  let body; try { body = req.body; } catch (e) {}
  const raw = body && body.pillars;
  if (!Array.isArray(raw) || raw.length !== 4) return fail(400, 'input', '사주 정보가 올바르지 않아요.');
  const pillars = raw.map((p, i) => (i === 3 && p == null ? null : parse(p)));
  if (pillars.some((p, i) => !p && !(i === 3 && raw[3] == null))) return fail(400, 'input', '사주 정보가 올바르지 않아요.');
  const key = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) return fail(500, 'no_key', 'API 키가 아직 등록되지 않았어요. 키를 넣은 뒤 다시 배포(Redeploy)해 주세요.');
  const today = kstDate();
  if (limited(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(), today)) return fail(429, 'limit', '오늘은 여기까지예요. 내일 다시 만나요.');

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, max_tokens: 1000, thinking: { type: 'disabled' }, system: GUIDE,
        messages: [{ role: 'user', content: facts(pillars, dayPillar(today)) }],
        output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = j.error || {}, c = String(e.type || ''), m = String(e.message || '');
      console.error('claude', r.status, c, m.slice(0, 200));
      if (r.status === 401) return fail(502, 'bad_key', 'API 키가 맞지 않아요. 키를 다시 확인해 주세요.');
      if (r.status === 402 || /credit balance|billing/i.test(m)) return fail(502, 'no_credit', 'API 크레딧이 없거나 다 썼어요. Console의 Billing을 확인해 주세요.');
      if (e.details && e.details.error_code === 'enforced_spend_limit_reached') return fail(502, 'spend', '정해 둔 월 사용 한도에 닿았어요.');
      if (r.status === 403) return fail(502, 'permission', '이 키에 권한이 없거나 서버 위치가 막혔어요. 키 권한과 vercel.json을 확인해 주세요.');
      if (r.status === 429 || r.status === 529) return fail(502, 'busy', '요청이 몰렸어요. 잠시 뒤 다시 해 주세요.');
      if (r.status === 404) return fail(502, 'model', '이 키로는 ' + MODEL + ' 모델을 쓸 수 없어요.');
      return fail(502, 'claude', 'Claude가 오류를 보냈어요. (' + r.status + ' ' + c.slice(0, 60) + ')');
    }
    const text = (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('');
    if (j.stop_reason !== 'end_turn' || !text) return fail(502, 'empty', '답이 끝까지 오지 않았어요. 다시 해 주세요.');
    const f = JSON.parse(text);
    return res.status(200).json({ ok: true, date: today, keyword: f.keyword, message: f.message, tip: f.tip, usage: { input: j.usage && j.usage.input_tokens, output: j.usage && j.usage.output_tokens } });
  } catch (e) {
    console.error('relay', e.name);
    return fail(502, 'network', 'Claude 응답이 늦어지고 있어요. 다시 해 주세요.');
  }
};
module.exports._test = { dayPillar, facts, parse };
