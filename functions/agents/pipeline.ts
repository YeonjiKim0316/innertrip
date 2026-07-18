// pipeline — 에이전트 오케스트레이션.
// planner → (trip-md 나오면) verifier → (조건부) budgeter/checker
// 하네스의 Orchestrator에 해당하지만, 순차 2단계라 Task 그래프는 두지 않는다.
import { runPlanner } from './planner';
import { runVerifier, VerifyReport } from './verifier';
import { runBudgeter } from './budgeter';
import { runChecker } from './checker';
import { runOptimizer } from './optimizer';
import { detectIntents } from '../lib/intent';
import { isDomestic } from '../lib/gemini';
import { NaverKeys } from '../lib/geocode';
// @ts-ignore - 기존 ESM 파서 (타입 없음)
import { parseFrontmatter } from '../lib/trip-md-parser.mjs';

export interface PipelineResult {
  reply: string;
  tripMd: string | null;
  report: VerifyReport | null;
  agents: string[];   // 실제로 실행된 에이전트 (관측용)
}

export async function runPipeline(
  geminiKey: string,
  kakaoKey: string,
  messages: { role: string; content: string }[],
  db?: any,
  naver?: NaverKeys,
): Promise<PipelineResult> {
  const agents = ['planner'];
  const t0 = Date.now();

  // 1단계: 일정 설계
  const { reply, tripMd } = await runPlanner(geminiKey, messages);
  if (!tripMd) return { reply, tripMd: null, report: null, agents };

  // 2단계: 실존·좌표 검증 (대부분 LLM 0회)
  const fm = parseFrontmatter(tripMd) || {};
  const destination: string = fm.destination || '';
  const domestic = isDomestic(destination);

  let md = tripMd;
  let report: VerifyReport | null = null;
  try {
    const v = await runVerifier(md, destination, domestic, kakaoKey, geminiKey, db, naver);
    md = v.md;
    report = v.report;
    agents.push('verifier');
  } catch {
    // 검증 실패해도 일정 자체는 살린다 — 좌표는 sandbox 단계에서 한 번 더 시도된다
  }

  // 동선 최적화 (이슈 있을 때만 LLM 1회)
  // 이미 오래 걸린 요청에 LLM을 더 얹으면 Safari 60초 한도를 넘긴다 — 여유 있을 때만 실행.
  if (Date.now() - t0 < 35_000) {
    try {
      const opt = await runOptimizer(geminiKey, md);
      if (opt.optimized) { md = opt.md; agents.push('optimizer'); }
    } catch {}
  }

  // 3단계(조건부): 사용자가 명시 요청했을 때만
  const intents = detectIntents(messages);
  if (intents.budget && Date.now() - t0 < 45_000) {
    try { md = await runBudgeter(geminiKey, md); agents.push('budgeter'); } catch {}
  }
  if (intents.checklist && Date.now() - t0 < 45_000) {
    try { md = await runChecker(geminiKey, md); agents.push('checker'); } catch {}
  }

  // 사용자에게 보이는 답변의 trip-md도 검증본으로 교체
  const finalReply = reply.replace(/```trip-md\s*\n[\s\S]*?```/, '```trip-md\n' + md + '\n```');

  return { reply: finalReply, tripMd: md, report, agents };
}
