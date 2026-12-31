import type { Metadata } from "next";
import { McpGuide } from "@/components/mcp-guide";
import feedData from "@/data/jobs.json";
import { rssFeedAlternates } from "@/app/site-metadata";
import { SitePage } from "@/app/site-page";
import "../api-docs/api-docs.css";
import "./mcp.css";

export const metadata: Metadata = {
  title: "MCP Setup & Instructions",
  description: "Connect your AI assistant to Endpoint Jobs. Human setup guidance and copyable agent instructions for the public MCP server.",
  alternates: { canonical: "/mcp", types: rssFeedAlternates() }
};

export default function McpPage() {
  return (
    <SitePage className="site-frame api-docs-frame" topbarUpdatedAt={feedData.updatedAt} updatedAt={feedData.updatedAt}>
      <McpGuide />
    </SitePage>
  );
}
