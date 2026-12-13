import { McpServer } from "@modelcontextprotocol/server";
import { registerArchitectureDeepDivePrompt } from "./prompts/architecture-deep-dive.js";
import { registerGetToKnowCaioPrompt } from "./prompts/get-to-know-caio.js";
import { registerRecruiterBriefPrompt } from "./prompts/recruiter-brief.js";
import { registerGetAchievementsTool } from "./tools/get-achievements.js";
import { registerGetArticlesTool } from "./tools/get-articles.js";
import { registerGetExperienceTool } from "./tools/get-experience.js";
import { registerGetFaqTool } from "./tools/get-faq.js";
import { registerGetGardenTopicTool } from "./tools/get-garden-topic.js";
import { registerGetInterestsTool } from "./tools/get-interests.js";
import { registerGetPersonalTool } from "./tools/get-personal.js";
import { registerGetProfileTool } from "./tools/get-profile.js";
import { registerGetProjectTool } from "./tools/get-project.js";
import { registerGetStackTool } from "./tools/get-stack.js";
import { registerListProjectsTool } from "./tools/list-projects.js";

export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
      },
    },
  );

  registerGetProfileTool(server);
  registerGetExperienceTool(server);
  registerListProjectsTool(server);
  registerGetProjectTool(server);
  registerGetStackTool(server);
  registerGetArticlesTool(server);
  registerGetPersonalTool(server);
  registerGetInterestsTool(server);
  registerGetFaqTool(server);
  registerGetGardenTopicTool(server);
  registerGetAchievementsTool(server);

  registerRecruiterBriefPrompt(server);
  registerArchitectureDeepDivePrompt(server);
  registerGetToKnowCaioPrompt(server);

  return server;
}
