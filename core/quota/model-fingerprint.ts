import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import type { FingerprintCheckItem, FingerprintProbeResult, FingerprintVerdict } from '../../shared/types';

export interface ProbeRunnerOptions {
  providerKey: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  mode: 'quick' | 'deep';
  proxyPort?: number;
}

interface HttpPostResult {
  status: number;
  headers: Record<string, string>;
  json: any;
  rawText: string;
  latencyMs: number;
}

interface FamilySpec {
  id: 'gpt-modern' | 'gpt-legacy' | 'claude' | 'deepseek' | 'gemini' | 'qwen' | 'other';
  label: string;
  cjkRange: [number, number];
  isReasoning?: boolean;
  expectLogprobs?: boolean;
}

const CJK_SAMPLE = '模型指纹校验测试中文分词效率对比一二三四五六七八九十甲乙丙丁戊己庚辛壬癸'; // 40 CJK chars

function inferFamily(model: string): FamilySpec {
  const m = model.toLowerCase().replace(/^[^/]+\//, '');
  if (/(?:^|-)(o1|o3|o4|gpt-5|gpt-6)/.test(m)) return { id: 'gpt-modern', label: 'OpenAI 新系 (o200k)', cjkRange: [0.80, 1.52], isReasoning: true, expectLogprobs: false };
  if (/gpt-4o|gpt-4\.1|chatgpt-4o/.test(m)) return { id: 'gpt-modern', label: 'OpenAI 4o/4.1 (o200k)', cjkRange: [0.80, 1.52], expectLogprobs: true };
  if (/gpt-4|gpt-3\.5/.test(m)) return { id: 'gpt-legacy', label: 'OpenAI 旧系 (cl100k)', cjkRange: [1.50, 2.60], expectLogprobs: true };
  if (/claude/.test(m)) return { id: 'claude', label: 'Anthropic Claude', cjkRange: [1.18, 2.30], isReasoning: /(3-7|3\.7|sonnet-4|opus-4|4-)/.test(m) };
  if (/deepseek/.test(m)) return { id: 'deepseek', label: 'DeepSeek', cjkRange: [0.42, 0.96], isReasoning: /(r1|reasoner)/.test(m) };
  if (/gemini/.test(m)) return { id: 'gemini', label: 'Google Gemini', cjkRange: [0.70, 1.45], isReasoning: /(2\.5|3|4|thinking|pro|neon|carbon|hydrogen)/.test(m) };
  if (/qwen/.test(m)) return { id: 'qwen', label: 'Qwen 通义', cjkRange: [0.42, 0.96], isReasoning: /qwq|thinking/.test(m) };
  return { id: 'other', label: '通用 OpenAI 兼容', cjkRange: [0.40, 2.50] };
}

async function postJsonSmart(urlStr: string, headers: Record<string, string>, body: unknown, proxyPort?: number, timeoutMs = 15000): Promise<HttpPostResult> {
  const payload = JSON.stringify(body);
  const fullHeaders = { 'Content-Type': 'application/json', Accept: 'application/json', ...headers };
  const t0 = Date.now();
  const tryDirect = async (): Promise<HttpPostResult> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(urlStr, { method: 'POST', headers: fullHeaders, body: payload, signal: ctrl.signal });
      const rawText = await r.text();
      const hdrs: Record<string, string> = {};
      r.headers.forEach((v, k) => { hdrs[k.toLowerCase()] = v; });
      let json: any = null;
      try { json = rawText ? JSON.parse(rawText) : null; } catch { /* non-json */ }
      return { status: r.status, headers: hdrs, json, rawText, latencyMs: Date.now() - t0 };
    } finally { clearTimeout(timer); }
  };
  try { return await tryDirect(); } catch (directErr) {
    if (!proxyPort) throw directErr;
    const u = new URL(urlStr);
    const pt0 = Date.now();
    return new Promise((resolve, reject) => {
      const cReq = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, timeout: 5000 });
      cReq.on('connect', (res, sock) => {
        if (res.statusCode !== 200) { sock.destroy(); return reject(directErr); }
        const req = https.request({
          hostname: u.hostname, port: Number(u.port) || 443, path: u.pathname + u.search, method: 'POST',
          headers: { ...fullHeaders, 'Content-Length': Buffer.byteLength(payload) }, timeout: timeoutMs,
          createConnection: () => tls.connect({ socket: sock, servername: u.hostname })
        }, r => {
          let rawText = ''; r.on('data', c => { rawText += c; });
          r.on('end', () => {
            const hdrs: Record<string, string> = {};
            for (const [k, v] of Object.entries(r.headers)) hdrs[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v || '');
            let json: any = null;
            try { json = rawText ? JSON.parse(rawText) : null; } catch { /* non-json */ }
            resolve({ status: r.statusCode || 0, headers: hdrs, json, rawText, latencyMs: Date.now() - pt0 });
          });
        });
        req.on('timeout', () => req.destroy(new Error('请求超时')));
        req.on('error', reject);
        req.end(payload);
      });
      cReq.on('timeout', () => { cReq.destroy(); reject(directErr); });
      cReq.on('error', () => reject(directErr));
      cReq.end();
    });
  }
}

interface NormalizedCall {
  ok: boolean;
  status: number;
  endpointUsed: string;
  id: string;
  model: string;
  text: string;
  systemFingerprint: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  hasUsageDetails: boolean;
  hasLogprobs: boolean;
  logprobTokens: string[];
  toolCalls: Array<{ name: string; args: string }>;
  headers: Record<string, string>;
  latencyMs: number;
  error?: string;
}

function normBase(baseUrl: string): string {
  const b = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  if (/\/v1$/i.test(b) || /\/llm-gw/i.test(b)) return b;
  return `${b}/v1`;
}

function parseChatResp(r: HttpPostResult, endpointUsed: string): NormalizedCall {
  const j = r.json || {};
  const ch = j.choices?.[0];
  const msg = ch?.message || {};
  const u = j.usage || {};
  const lp = ch?.logprobs?.content;
  const tcs = Array.isArray(msg.tool_calls) ? msg.tool_calls.map((t: any) => ({ name: String(t?.function?.name || ''), args: String(t?.function?.arguments || '') })) : [];
  const pTok = Number(u.prompt_tokens ?? u.input_tokens) || 0;
  const cTok = Number(u.completion_tokens ?? u.output_tokens) || 0;
  const rTok = Number(u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens) || 0;
  const cacheTok = Number(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? u.cache_read_input_tokens) || 0;
  return {
    ok: r.status >= 200 && r.status < 300 && !j.error,
    status: r.status, endpointUsed,
    id: String(j.id || ''), model: String(j.model || ''),
    text: String(msg.content ?? '').trim(),
    systemFingerprint: String(j.system_fingerprint || ''),
    promptTokens: pTok, completionTokens: cTok, totalTokens: Number(u.total_tokens) || (pTok + cTok),
    cachedTokens: cacheTok, reasoningTokens: rTok,
    hasUsageDetails: Boolean(u.prompt_tokens_details || u.completion_tokens_details || u.input_tokens_details || u.output_tokens_details),
    hasLogprobs: Array.isArray(lp) && lp.length > 0,
    logprobTokens: Array.isArray(lp) ? lp.slice(0, 4).map((x: any) => String(x?.token ?? '')) : [],
    toolCalls: tcs, headers: r.headers, latencyMs: r.latencyMs,
    error: j.error?.message || (r.status >= 400 ? `HTTP ${r.status}: ${r.rawText.slice(0, 120)}` : undefined)
  };
}

function parseResponsesApi(r: HttpPostResult, endpointUsed: string): NormalizedCall {
  const j = r.json || {};
  const u = j.usage || {};
  const outArr = Array.isArray(j.output) ? j.output : [];
  const texts: string[] = [];
  const tcs: Array<{ name: string; args: string }> = [];
  for (const item of outArr) {
    if (item?.type === 'function_call') tcs.push({ name: String(item.name || ''), args: String(item.arguments || '') });
    if (Array.isArray(item?.content)) {
      for (const c of item.content) if (typeof c?.text === 'string') texts.push(c.text);
    }
  }
  const pTok = Number(u.input_tokens ?? u.prompt_tokens) || 0;
  const cTok = Number(u.output_tokens ?? u.completion_tokens) || 0;
  const rTok = Number(u.output_tokens_details?.reasoning_tokens) || 0;
  const cacheTok = Number(u.input_tokens_details?.cached_tokens) || 0;
  return {
    ok: r.status >= 200 && r.status < 300 && !j.error,
    status: r.status, endpointUsed,
    id: String(j.id || ''), model: String(j.model || ''),
    text: String(j.output_text || texts.join('')).trim(),
    systemFingerprint: String(j.system_fingerprint || ''),
    promptTokens: pTok, completionTokens: cTok, totalTokens: Number(u.total_tokens) || (pTok + cTok),
    cachedTokens: cacheTok, reasoningTokens: rTok,
    hasUsageDetails: Boolean(u.input_tokens_details || u.output_tokens_details),
    hasLogprobs: false, logprobTokens: [], toolCalls: tcs, headers: r.headers, latencyMs: r.latencyMs,
    error: j.error?.message || (r.status >= 400 ? `HTTP ${r.status}: ${r.rawText.slice(0, 120)}` : undefined)
  };
}

async function sendProbe(
  opts: ProbeRunnerOptions,
  prompt: string,
  maxTok: number,
  extra?: { logprobs?: boolean; tools?: any[]; preferResponses?: boolean }
): Promise<NormalizedCall> {
  const base = normBase(opts.baseUrl);
  const hdr = { Authorization: `Bearer ${opts.apiKey}` };
  const tryResponses = async (): Promise<NormalizedCall> => {
    const body: any = { model: opts.model, input: prompt, max_output_tokens: Math.max(16, maxTok) };
    if (extra?.tools?.length) {
      body.tools = extra.tools.map((t: any) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters }));
    }
    const r = await postJsonSmart(`${base}/responses`, hdr, body, opts.proxyPort, 18000);
    return parseResponsesApi(r, '/responses');
  };
  if (extra?.preferResponses) return tryResponses();

  const body: any = { model: opts.model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTok };
  if (extra?.logprobs) { body.temperature = 0; body.logprobs = true; body.top_logprobs = 3; }
  if (extra?.tools?.length) { body.tools = extra.tools; body.tool_choice = 'auto'; }
  let res = parseChatResp(await postJsonSmart(`${base}/chat/completions`, hdr, body, opts.proxyPort, 18000), '/chat/completions');
  if (!res.ok && res.status === 400 && /max_completion_tokens|temperature|logprobs|unsupported/i.test(res.error || '')) {
    const retry: any = { model: opts.model, messages: [{ role: 'user', content: prompt }], max_completion_tokens: Math.max(16, maxTok) };
    if (extra?.tools?.length) { retry.tools = extra.tools; retry.tool_choice = 'auto'; }
    res = parseChatResp(await postJsonSmart(`${base}/chat/completions`, hdr, retry, opts.proxyPort, 18000), '/chat/completions');
  }
  if (!res.ok && (res.status === 404 || /responses|v1\/responses|not supported.*chat/i.test(res.error || ''))) {
    const r2 = await tryResponses().catch(() => null);
    if (r2?.ok) return r2;
  }
  return res;
}

function modelMatchesFamily(req: string, ret: string, fam: FamilySpec): 'exact' | 'family' | 'mismatch' {
  const norm = (s: string) => s.toLowerCase().replace(/^[^/]+\//, '').trim();
  const a = norm(req), b = norm(ret);
  if (!b) return 'family';
  if (a === b || b.startsWith(`${a}-`) || a.startsWith(`${b}-`)) return 'exact';
  const retFam = inferFamily(b);
  if (fam.id !== 'other' && retFam.id !== 'other' && fam.id !== retFam.id) return 'mismatch';
  const coreA = a.replace(/-(?:20\d{2}[-]?\d{2}[-]?\d{2}|latest|preview|exp).*$/i, '');
  const coreB = b.replace(/-(?:20\d{2}[-]?\d{2}[-]?\d{2}|latest|preview|exp).*$/i, '');
  return (coreA && coreB && (coreA.includes(coreB) || coreB.includes(coreA))) ? 'exact' : 'mismatch';
}

function inspectHeaders(headers: Record<string, string>, id: string, fp: string, fam: FamilySpec): FingerprintCheckItem {
  const officialHits: string[] = [];
  if (headers['openai-processing-ms'] || headers['openai-version'] || headers['openai-organization']) officialHits.push('OpenAI 官方头');
  if (headers['anthropic-ratelimit-requests-limit'] || headers['request-id']?.startsWith('req_')) officialHits.push('Anthropic 官方头');
  if (headers['x-goog-api-client'] || headers['server']?.toLowerCase().includes('scaffolding')) officialHits.push('Google 官方头');
  const relayHits: string[] = [];
  for (const k of Object.keys(headers)) {
    if (/one-?api|new-?api|veloera|sub2api|relay|litellm/i.test(k + ':' + headers[k])) relayHits.push(k);
  }
  const bits: string[] = [];
  if (id) bits.push(`ID=${id.slice(0, 18)}`);
  if (fp) bits.push(`fp=${fp}`);
  if (officialHits.length) bits.push(officialHits.join('/'));
  if (relayHits.length) bits.push(`中转头:${relayHits.slice(0, 2).join(',')}`);
  const idWeird = (fam.id === 'claude' && id && !id.startsWith('msg_') && !id.startsWith('chatcmpl-'))
    || (fam.id.startsWith('gpt') && id && !id.startsWith('chatcmpl-') && !id.startsWith('resp_'));
  return {
    id: 'wire',
    label: '协议与响应头指纹',
    status: idWeird ? 'warn' : (officialHits.length || fp ? 'pass' : 'info'),
    summary: bits.length ? bits.join(' · ') : '标准兼容响应（未透传上游指纹头）',
    detail: idWeird ? `声称 ${fam.label} 但响应 ID 前缀非常见格式（中转站转码或逆向池常见）` : undefined
  };
}

export async function runModelFingerprintProbe(opts: ProbeRunnerOptions): Promise<FingerprintProbeResult> {
  const fam = inferFamily(opts.model);
  const checks: FingerprintCheckItem[] = [];
  let estTokens = 0;
  let tps: number | null = null;
  const pA = await sendProbe(opts, 'Reply OK', 4, { logprobs: fam.expectLogprobs });
  estTokens += pA.totalTokens;
  if (!pA.ok) {
    return {
      testedAt: Date.now(), providerKey: opts.providerKey, providerName: opts.providerName,
      endpointUsed: pA.endpointUsed, requestedModel: opts.model, returnedModel: pA.model || null,
      claimedFamily: fam.label, mode: opts.mode, verdict: 'fail',
      headline: `探针请求失败：${pA.error || `HTTP ${pA.status}`}`,
      latencyMs: pA.latencyMs, tps: null, estTokens, checks: [], error: pA.error || `HTTP ${pA.status}`
    };
  }
  const useResp = pA.endpointUsed === '/responses';
  const mm = modelMatchesFamily(opts.model, pA.model, fam);
  checks.push({
    id: 'model', label: '回传模型版本号',
    status: mm === 'mismatch' ? 'fail' : (pA.model ? 'pass' : 'warn'),
    summary: pA.model ? `${pA.model}${mm === 'mismatch' ? '（与请求家族不符！）' : '（与请求一致）'}` : '服务端未回传 model 字段'
  });
  checks.push(inspectHeaders(pA.headers, pA.id, pA.systemFingerprint, fam));

  const pB = await sendProbe(opts, `Reply OK\n${CJK_SAMPLE}`, 4, { preferResponses: useResp });
  estTokens += pB.totalTokens;
  if (pB.ok && pB.promptTokens > 0 && pA.promptTokens > 0) {
    const delta = pB.promptTokens - pA.promptTokens;
    const ratio = Number((delta / CJK_SAMPLE.length).toFixed(2));
    const [lo, hi] = fam.cjkRange;
    const inRange = ratio >= lo && ratio <= hi;
    const nearRange = ratio >= lo - 0.16 && ratio <= hi + 0.18;
    const st = fam.id === 'other' ? 'info' : inRange ? 'pass' : (nearRange ? 'warn' : 'fail');
    checks.push({
      id: 'tokenizer', label: 'Tokenizer 差分分词密度', status: st,
      summary: `Δ${delta} tok / 40字 = ${ratio} tok/字（${fam.label} 预期 ${lo}~${hi}）`,
      detail: st === 'fail' ? '中文分词密度明显偏离宣称家族词表，疑似后端被替换为其他家族模型' : '两次差分已抵消模板与系统提示词开销'
    });
  } else {
    checks.push({ id: 'tokenizer', label: 'Tokenizer 差分分词密度', status: 'warn', summary: '服务端未返回有效 prompt_tokens 计数' });
  }

  if (fam.expectLogprobs && !useResp) {
    checks.push({
      id: 'logprobs', label: 'Logprobs 概率分布透传',
      status: pA.hasLogprobs ? 'pass' : 'warn',
      summary: pA.hasLogprobs ? `支持（示例词元：${pA.logprobTokens.join(' | ')}）` : '未返回 logprobs（逆向号池或非官方透传常见）'
    });
  }
  checks.push({
    id: 'usage', label: 'Usage 精细计费字段',
    status: pA.hasUsageDetails || pB.hasUsageDetails ? 'pass' : 'info',
    summary: pA.hasUsageDetails || pB.hasUsageDetails ? '已透传 cached_tokens / reasoning_tokens 子结构' : '仅返回基础总 token（未见子明细结构）'
  });

  if (opts.mode === 'deep') {
    const toolDef = [{ type: 'function', function: { name: 'get_probe_code', description: 'Return probe integer code', parameters: { type: 'object', properties: { code: { type: 'integer' } }, required: ['code'] } } }];
    const pC = await sendProbe(opts, 'Call function get_probe_code with code=4242.', 64, { tools: toolDef, preferResponses: useResp });
    estTokens += pC.totalTokens;
    const hitTool = pC.ok && pC.toolCalls.some(t => t.name === 'get_probe_code' && t.args.includes('4242'));
    checks.push({
      id: 'tools', label: 'Strict Tool Call 工具调用',
      status: hitTool ? 'pass' : 'warn',
      summary: hitTool ? '原生结构化 tool_calls 透传正常（参数 4242 精确命中）' : (pC.ok ? '未返回规范 tool_calls（疑似代理吞掉工具定义或退化纯文本）' : `工具调用报错：${pC.error}`)
    });
    const pD = await sendProbe(opts, 'Compute 37 * 43 + 19 * 23. Reply ONLY with the final integer.', 256, { preferResponses: useResp });
    estTokens += pD.totalTokens;
    const ansOk = pD.ok && /\b2028\b/.test(pD.text);
    if (pD.ok && pD.completionTokens > 0 && pD.latencyMs > 0) tps = Number((pD.completionTokens / (pD.latencyMs / 1000)).toFixed(1));
    const rMissing = Boolean(fam.isReasoning && pD.ok && pD.reasoningTokens === 0 && !pD.hasUsageDetails);
    checks.push({
      id: 'reasoning', label: '推理精度与思考链检验',
      status: !pD.ok ? 'warn' : (!ansOk ? 'fail' : rMissing ? 'warn' : 'pass'),
      summary: !pD.ok ? `调用失败：${pD.error}` : `心算校验 ${ansOk ? '通过 (2028)' : `错误 (${pD.text.slice(0, 24) || '空'})`} · 思考 ${pD.reasoningTokens} tok${tps ? ` · ${tps} tok/s` : ''}`,
      detail: rMissing ? '该模型家族通常具备思考链，但响应未见 reasoning_tokens 字段' : undefined
    });
  }

  const fails = checks.filter(c => c.status === 'fail').length;
  const warns = checks.filter(c => c.status === 'warn').length;
  const verdict: FingerprintVerdict = fails > 0 ? 'fail' : (warns > 0 ? 'warn' : 'pass');
  const headline = verdict === 'fail'
    ? `检测到 ${fails} 项高危异常，疑似掉包或严重降级`
    : verdict === 'warn'
      ? `发现 ${warns} 项存疑特征（建议核对明细或开启深度验真）`
      : `核心指纹与 ${fam.label} 特征吻合`;
  return {
    testedAt: Date.now(), providerKey: opts.providerKey, providerName: opts.providerName,
    endpointUsed: pA.endpointUsed, requestedModel: opts.model, returnedModel: pA.model || null,
    claimedFamily: fam.label, mode: opts.mode, verdict, headline,
    latencyMs: pA.latencyMs, tps, estTokens, checks, error: null
  };
}
