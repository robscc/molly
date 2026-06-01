import { generateSubcommandHelp, WIKI_SUBCOMMANDS } from "../../shared/commands.js";
import { authFetch } from "../auth.js";
import type { CommandContext } from "./types.js";
import { sysMessage, API_BASE, formatFetchError } from "./types.js";

const WIKI_API = `${API_BASE}/api/wiki`;

/** Type icon map for association display */
const TYPE_ICONS: Record<string, string> = {
  semantic: "📝",
  "tag-overlap": "🏷",
  "co-occur": "🔗",
  temporal: "⏰",
  hierarchy: "🌳",
};

/** Fetch helper with error status check and auth */
function wikiFetch(url: string, options?: RequestInit): Promise<any> {
  return authFetch(url, options).then((r) => {
    if (!r.ok) throw new Error(`Server returned ${r.status}: ${r.statusText}`);
    return r.json();
  });
}

/** Format a fetch error with server-down hint */
function wikiErr(err: unknown): string {
  return formatFetchError(err);
}

/** /wiki [subcommand] [args...] */
export function handleWiki(ctx: CommandContext) {
  const { args, dispatch, state } = ctx;
  const sub = args[0];

  if (!sub || sub === "search") {
    const query = args.slice(1).join(" ") || state.sessionAlias || "";
    wikiFetch(`${WIKI_API}/search?q=${encodeURIComponent(query)}`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const results = data.results || [];
        if (results.length === 0) {
          dispatch(sysMessage(`📚 No wiki entries found for "${query}".`));
          return;
        }
        const list = results.map((r: any) =>
          `  📄 ${r.title} (score: ${(r.score * 100).toFixed(0)}%)\n     ${r.path} [${r.permission}]\n     ${r.tags.join(", ")}`,
        ).join("\n\n");
        dispatch(sysMessage(`📚 Wiki search: "${query}" (${results.length} results)\n\n${list}`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki search failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "list") {
    wikiFetch(`${WIKI_API}/list`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const pages = data.pages || [];
        if (pages.length === 0) { dispatch(sysMessage("📚 Wiki is empty.")); return; }
        const list = pages.slice(0, 30).map((p: any) =>
          `  ${p.title} — ${p.path} [${p.permission}]`,
        ).join("\n");
        const more = pages.length > 30 ? `\n  ... and ${pages.length - 30} more` : "";
        dispatch(sysMessage(`📚 Wiki pages (${pages.length} total):\n\n${list}${more}`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki list failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "stats") {
    wikiFetch(`${WIKI_API}/stats`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const byDir = Object.entries(data.pagesByDir || {}).map(([d, n]) => `  ${d}: ${n}`).join("\n");
        dispatch(sysMessage(
          `📊 Wiki Statistics\n  Vault: ${data.vaultPath}\n  Pages: ${data.totalPages}\n  Links: ${data.totalLinks}\n  Tags: ${data.totalTags}\n  Last indexed: ${data.lastIndexed}\n\nPages by directory:\n${byDir}\n\nTop tags: ${(data.uniqueTags || []).slice(0, 15).join(", ")}`,
        ));
      })
      .catch((err) => dispatch(sysMessage(`Wiki stats failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "index") {
    dispatch(sysMessage("🔄 Rebuilding wiki index..."));
    wikiFetch(`${WIKI_API}/index`, { method: "POST" })
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        dispatch(sysMessage(`✅ Wiki index rebuilt: ${data.indexed} pages, ${data.tags} tags`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki index failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "ingest" && args[1]) {
    const rawPath = args.slice(1).join(" ");
    dispatch(sysMessage(`📥 Compiling ${rawPath}...`));
    wikiFetch(`${WIKI_API}/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: rawPath }),
    })
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }

        const lines = [
          `✅ Compiled: ${data.created.length} new pages, ${data.updated.length} updated, ${data.newLinks} cross-links`,
        ];

        // Show discovered associations
        const associations = data.discoveredAssociations || [];
        if (associations.length > 0) {
          lines.push("");
          lines.push("  Auto-discovered associations:");
          for (const assoc of associations.slice(0, 8)) {
            const icon = TYPE_ICONS[assoc.type] || "📝";
            const applied = assoc.autoApplied ? " → ✅ linked" : " → suggested";
            lines.push(`  ├─ ${icon} "${assoc.page}" ↔ "${assoc.relatedTo}" (${assoc.type}: ${(assoc.score * 100).toFixed(0)}%)${applied}`);
          }
          if (associations.length > 8) {
            lines.push(`  └─ ... and ${associations.length - 8} more`);
          }
        }

        dispatch(sysMessage(lines.join("\n")));
      })
      .catch((err) => dispatch(sysMessage(`Wiki ingest failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "build") {
    dispatch(sysMessage("🔨 Building wiki from all documents in vault...\nThis may take a while depending on the number of files."));
    wikiFetch(`${WIKI_API}/build`, { method: "POST" })
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const lines = [
          `✅ Wiki build complete!`,
          `  📄 Scanned: ${data.scanned} documents`,
          `  ✨ Created: ${data.created.length} new pages`,
          `  🔄 Updated: ${data.updated.length} pages`,
          `  🔗 Cross-links: ${data.newLinks}`,
          `  ⏱️  Duration: ${(data.duration / 1000).toFixed(1)}s`,
        ];
        dispatch(sysMessage(lines.join("\n")));
      })
      .catch((err) => dispatch(sysMessage(`Wiki build failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "graph") {
    const graphArgs = args.slice(1);
    const params = new URLSearchParams();
    for (const arg of graphArgs) {
      if (arg.startsWith("tag:")) params.set("tag", arg.slice(4));
      else if (arg.startsWith("depth:")) params.set("depth", arg.slice(6));
      else if (arg.startsWith("maxNodes:")) params.set("maxNodes", arg.slice(9));
      else if (arg === "--related") params.set("related", "true");
      else if (arg.startsWith("minAssoc:")) params.set("minAssocScore", arg.slice(9));
      else params.set("center", arg);
    }

    wikiFetch(`${WIKI_API}/graph?${params.toString()}`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const stats = data.stats || {};
        const assocInfo = stats.associationEdges
          ? `, ${stats.associationEdges} auto-discovered`
          : "";
        const header = `🕸️ Wiki Graph (${stats.nodes} nodes, ${stats.edges} edges${assocInfo}, ${stats.components} components)\n\n`;
        dispatch(sysMessage(header + "```mermaid\n" + data.mermaid + "\n```"));
      })
      .catch((err) => dispatch(sysMessage(`Wiki graph failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "related" && args[1]) {
    const title = args.slice(1).join(" ");
    dispatch(sysMessage(`🔍 Finding pages related to "${title}"...`));
    wikiFetch(`${WIKI_API}/related?title=${encodeURIComponent(title)}&topK=10`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const related = data.related || [];
        const clusters = data.clusters || [];

        if (related.length === 0) {
          dispatch(sysMessage(`🔍 No auto-discovered associations for "${title}".\n   Try adding more tags or content to improve discoverability.`));
          return;
        }

        const header = `🔍 Related to "${title}"\n\n  Score  Type              Page                    Reason\n  ${"─".repeat(65)}`;
        const list = related.map((r: any) => {
          const icon = TYPE_ICONS[r.type] || "📝";
          const tags = r.tags.length > 0 ? `tags: ${r.tags.slice(0, 2).join(", ")}` : r.type;
          return `  ${(r.score * 100).toFixed(0).padStart(4)}   ${icon} ${r.type.padEnd(15)} ${r.title.padEnd(23)} ${tags}`;
        }).join("\n");

        let output = `${header}\n${list}`;

        if (clusters.length > 0) {
          output += "\n\n  Clusters:";
          for (const c of clusters) {
            output += `\n  🧩 "${c.label}" (${c.members.length} pages, density: ${c.density})`;
          }
        }

        dispatch(sysMessage(output));
      })
      .catch((err) => dispatch(sysMessage(`Wiki related failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "discover") {
    dispatch(sysMessage("💡 Running knowledge discovery scan...\n   This analyzes all wiki pages for automatic associations."));
    wikiFetch(`${WIKI_API}/discover`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }

        const stats = data.stats || {};
        const strong = data.strong || [];
        const clusters = data.clusters || [];
        const orphanBridges = data.orphanBridges || [];
        const mergeCandidates = data.mergeCandidates || [];

        const lines: string[] = [
          `💡 Knowledge Discovery Report`,
          ``,
          `📊 Stats: ${stats.totalPages} pages, ${stats.totalAssociations} associations, ${stats.totalClusters} clusters`,
          `   Average association score: ${((stats.avgScore || 0) * 100).toFixed(1)}%`,
          ``,
        ];

        // Strong associations
        if (strong.length > 0) {
          lines.push(`  Strong associations (score > 0.8):`);
          for (const edge of strong.slice(0, 10)) {
            const icon = TYPE_ICONS[edge.type] || "📝";
            lines.push(`  ├─ ${icon} "${edge.source}" ↔ "${edge.target}" (${edge.type}: ${(edge.score * 100).toFixed(0)}%)`);
          }
          if (strong.length > 10) {
            lines.push(`  └─ ... and ${strong.length - 10} more`);
          }
          lines.push("");
        }

        // Clusters
        if (clusters.length > 0) {
          lines.push(`  Emerging Clusters:`);
          for (const c of clusters.slice(0, 8)) {
            lines.push(`  ├─ 🧩 "${c.label}" (${c.members.length} pages, density: ${c.density})`);
            lines.push(`  │   └─ ${c.members.slice(0, 5).join(", ")}${c.members.length > 5 ? "..." : ""}`);
          }
          lines.push("");
        }

        // Orphan bridges
        if (orphanBridges.length > 0) {
          lines.push(`  Orphan Bridges (previously disconnected, now associated):`);
          for (const edge of orphanBridges.slice(0, 5)) {
            const icon = TYPE_ICONS[edge.type] || "📝";
            lines.push(`  ├─ ${icon} "${edge.source}" ←→ "${edge.target}" (${edge.type}: ${(edge.score * 100).toFixed(0)}%)`);
          }
          lines.push("");
        }

        // Merge candidates
        if (mergeCandidates.length > 0) {
          lines.push(`  Suggested Actions:`);
          for (const mc of mergeCandidates.slice(0, 5)) {
            lines.push(`  ├─ Consider merging: "${mc.pageA}" ↔ "${mc.pageB}" (overlap: ${(mc.overlap * 100).toFixed(0)}%)`);
          }
          lines.push("");
        }

        if (strong.length === 0 && clusters.length === 0) {
          lines.push("  No significant associations found.");
          lines.push("  Try adding more pages with shared tags to improve discovery.");
        }

        dispatch(sysMessage(lines.join("\n")));
      })
      .catch((err) => dispatch(sysMessage(`Wiki discover failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "backlinks" && args[1]) {
    const title = args.slice(1).join(" ");
    wikiFetch(`${WIKI_API}/backlinks?title=${encodeURIComponent(title)}`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const backlinks = data.backlinks || [];
        if (backlinks.length === 0) { dispatch(sysMessage(`🔗 No pages link to "${title}".`)); return; }
        const list = backlinks.map((bl: any) => {
          const extra = bl.context ? `\n     "${bl.context}"` : "";
          return `  📄 ${bl.fromTitle}\n     ${bl.fromPath}${extra}`;
        }).join("\n\n");
        dispatch(sysMessage(`🔗 Backlinks for "${title}" (${backlinks.length} pages):\n\n${list}`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki backlinks failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "orphans") {
    wikiFetch(`${WIKI_API}/orphans`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const pages = data.pages || [];
        if (pages.length === 0) { dispatch(sysMessage("🏝️ No orphan pages found — all pages have incoming links!")); return; }
        const list = pages.slice(0, 20).map((p: any) =>
          `  📄 ${p.title} (${p.outgoingLinks} outgoing links)\n     ${p.path}`,
        ).join("\n\n");
        const more = pages.length > 20 ? `\n\n  ... and ${pages.length - 20} more` : "";
        dispatch(sysMessage(`🏝️ Orphan pages (${pages.length} pages with no incoming links):\n\n${list}${more}`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki orphans failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "history") {
    const path = args.slice(1).join(" ") || ".";
    const params = new URLSearchParams({ path, limit: "15" });
    wikiFetch(`${WIKI_API}/history?${params.toString()}`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const entries = data.entries || [];
        if (entries.length === 0) { dispatch(sysMessage(`📜 No history found for "${path}".`)); return; }
        const list = entries.map((e: any) => {
          const stats = e.diffStats ? ` (+${e.diffStats.insertions}/-${e.diffStats.deletions})` : "";
          const date = new Date(e.date).toLocaleDateString();
          return `  ${e.commitHash} ${date} ${e.author}${stats}\n     ${e.message}`;
        }).join("\n\n");
        dispatch(sysMessage(`📜 History for "${path}" (${entries.length} commits):\n\n${list}`));
      })
      .catch((err) => dispatch(sysMessage(`Wiki history failed: ${wikiErr(err)}`)));
    return;
  }

  if (sub === "diff" && args.length >= 3) {
    const diffPath = args[1];
    const from = args[2];
    const to = args[3];
    const params = new URLSearchParams({ path: diffPath, from });
    if (to) params.set("to", to);

    wikiFetch(`${WIKI_API}/diff?${params.toString()}`)
      .then((data) => {
        if (data.error) { dispatch(sysMessage(`Wiki error: ${data.error}`)); return; }
        const hunks = data.hunks || [];
        if (hunks.length === 0) { dispatch(sysMessage("📜 No differences found.")); return; }
        let diffText = `📜 Diff: ${diffPath}\n   ${data.fromHash} → ${data.toHash}\n\n`;
        for (const hunk of hunks.slice(0, 10)) {
          diffText += `${hunk.header}\n`;
          for (const line of hunk.lines.slice(0, 50)) {
            const prefix = line.type === "add" ? "+" : line.type === "delete" ? "-" : " ";
            diffText += `${prefix}${line.content}\n`;
          }
          diffText += "\n";
        }
        dispatch(sysMessage(diffText));
      })
      .catch((err) => dispatch(sysMessage(`Wiki diff failed: ${wikiErr(err)}`)));
    return;
  }

  // Unknown subcommand — show help
  dispatch(sysMessage(generateSubcommandHelp("/wiki", WIKI_SUBCOMMANDS)));
}
