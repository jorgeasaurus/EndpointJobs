import type { ReactNode } from "react";

import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import type { EndpointTool, Platform } from "@/types/job";

// Adapted from Beautiful UI's Tool Chips primitive.
// https://www.beautifului.dev/#tool-chips
export function ToolChips({
  platforms,
  tools,
  variant = "compact",
  limit = 8
}: {
  platforms: readonly Platform[];
  tools: readonly EndpointTool[];
  variant?: "compact" | "grouped";
  limit?: number;
}) {
  if (platforms.length + tools.length === 0) return null;

  if (variant === "grouped") {
    return (
      <div className="tool-chip-groups">
        <ChipGroup title="Platforms" variant="platform" labels={platforms} />
        <ChipGroup title="Tools" variant="tool" labels={tools.map(getEndpointToolLabel)} />
      </div>
    );
  }

  const visiblePlatforms = platforms.slice(0, limit);
  const visibleTools = tools.slice(0, limit - visiblePlatforms.length);
  return (
    <ul className="tag-row tool-chips" aria-label="Matched tools and platforms">
      <PlatformChips platforms={visiblePlatforms} />
      <EndpointToolChips tools={visibleTools} />
      <HiddenChips
        count={platforms.length + tools.length - visiblePlatforms.length - visibleTools.length}
        hint="; open job details to view"
      />
    </ul>
  );
}

function ChipGroup({ labels, title, variant }: { labels: readonly string[]; title: string; variant: string }) {
  if (labels.length === 0) return null;
  return (
    <section>
      <h4>{title}</h4>
      <div className="tool-chips">
        {labels.map((label) => (
          <span className={`tool-chip tool-chip--${variant}`} key={label}>{label}</span>
        ))}
      </div>
    </section>
  );
}

export function PlatformChips({ platforms }: { platforms: readonly Platform[] }) {
  return platforms.map((platform) => (
    <Chip key={platform} label={`Platform: ${platform}`} variant="platform">{platform}</Chip>
  ));
}

export function EndpointToolChips({ tools }: { tools: readonly EndpointTool[] }) {
  return tools.map((tool) => {
    const label = getEndpointToolLabel(tool);
    return <Chip key={tool} label={`Tool: ${label}`} variant="tool">{label}</Chip>;
  });
}

export function HiddenChips({ count, hint = "" }: { count: number; hint?: string }) {
  if (count === 0) return null;
  const noun = count === 1 ? "technology" : "technologies";
  return <Chip label={`${count} additional ${noun}${hint}`} variant="more">+{count} more</Chip>;
}

function Chip({ children, label, variant }: { children: ReactNode; label: string; variant: string }) {
  return <li aria-label={label} className={`tool-chip tool-chip--${variant}`}>{children}</li>;
}
