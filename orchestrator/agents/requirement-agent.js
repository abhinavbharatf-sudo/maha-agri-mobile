import { aiRuntime } from '../ai-runtime.js';

/**
 * Specialized Agent A: Requirement & Architecture Agent (Deterministic Rules + AI Synthesis)
 */

export class RequirementAgent {
  async analyze(task, options = {}) {
    const analysis = await aiRuntime.generateRequirements(task, options);

    // Always enforce non-negotiable platform acceptance criteria
    const baselineCriteria = [
      'Strict TypeScript compilation (tsc --noEmit) passes with code 0.',
      'All 449 unit and lifecycle regression tests pass without failure.',
      'Production build compiles cleanly without chunk errors.',
      'No regression in existing business rules or external integrations.',
      'Zero unapproved database mutations against Staging or Production.',
    ];

    if (!Array.isArray(analysis.acceptanceCriteria)) {
      analysis.acceptanceCriteria = [];
    }

    for (const c of baselineCriteria) {
      if (!analysis.acceptanceCriteria.includes(c)) {
        analysis.acceptanceCriteria.push(c);
      }
    }

    return analysis;
  }
}

export const requirementAgent = new RequirementAgent();
