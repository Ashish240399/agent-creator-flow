import type { FlowTemplate } from "@/lib/agentflow/templates";
import { approvedReplyTemplate } from "@/lib/agentflow/templates/approved-reply";
import { deepResearchTemplate } from "@/lib/agentflow/templates/deep-research";
import { ragRewriteLoopTemplate } from "@/lib/agentflow/templates/rag-rewrite-loop";
import { structuredExtractionTemplate } from "@/lib/agentflow/templates/structured-extraction";
import { supervisorWorkersTemplate } from "@/lib/agentflow/templates/supervisor-workers";
import { supportRouterTemplate } from "@/lib/agentflow/templates/support-router";

/** The patterns every workspace can start from. Written for this app; see PRD section 6. */
export const BUILT_IN_TEMPLATES: FlowTemplate[] = [supportRouterTemplate, approvedReplyTemplate, structuredExtractionTemplate, ragRewriteLoopTemplate, deepResearchTemplate, supervisorWorkersTemplate];
