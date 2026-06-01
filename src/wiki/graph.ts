/**
 * WikiGraph — generates Mermaid diagrams from wiki link structure.
 *
 * Supports:
 *   - Global graph (top-N most connected pages)
 *   - Ego-graph (N hops from a center page)
 *   - Tag-filtered subgraph
 *   - Related mode (includes auto-discovered association edges)
 */
import type { WikiEntry, GraphOptions, GraphData, GraphNode, GraphEdge } from "./types.js";
import type { WikiIndexer } from "./indexer.js";
import { AssociationEngine } from "./association.js";
import { resolveSessionIdentity } from "./permission.js";
import type { AssociationEdge } from "./types.js";

/** Pastel color palette for tag-based node coloring */
const TAG_COLORS = [
  "#e1f5fe", // light blue
  "#fff3e0", // light orange
  "#e8f5e9", // light green
  "#fce4ec", // light pink
  "#f3e5f5", // light purple
  "#e0f2f1", // light teal
  "#fff9c4", // light yellow
  "#efebe9", // light brown
  "#e8eaf6", // light indigo
  "#fbe9e7", // light deep-orange
];

/**
 * Build a title → entry map (lowercase keys).
 */
function buildTitleMap(entries: WikiEntry[]): Map<string, WikiEntry> {
  const map = new Map<string, WikiEntry>();
  for (const entry of entries) {
    map.set(entry.title.toLowerCase(), entry);
    // Also map basename
    const basename = entry.relativePath
      .split("/")
      .pop()
      ?.replace(/\.md$/, "")
      .toLowerCase();
    if (basename && !map.has(basename)) {
      map.set(basename, entry);
    }
  }
  return map;
}

/**
 * Compute link degree (in + out) for sorting.
 */
function computeDegrees(entries: WikiEntry[], titleMap: Map<string, WikiEntry>): Map<string, number> {
  const degrees = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.title.toLowerCase();
    degrees.set(key, (degrees.get(key) || 0) + entry.links.length);
    for (const link of entry.links) {
      const target = titleMap.get(link.toLowerCase());
      const targetKey = target ? target.title.toLowerCase() : link.toLowerCase();
      degrees.set(targetKey, (degrees.get(targetKey) || 0) + 1);
    }
  }
  return degrees;
}

/**
 * Find connected components using BFS.
 */
function countComponents(nodes: Set<string>, edges: GraphEdge[]): number {
  const adj = new Map<string, Set<string>>();
  for (const node of nodes) {
    adj.set(node, new Set());
  }
  for (const edge of edges) {
    adj.get(edge.from)?.add(edge.to);
    adj.get(edge.to)?.add(edge.from);
  }

  const visited = new Set<string>();
  let components = 0;
  for (const node of nodes) {
    if (visited.has(node)) continue;
    components++;
    const queue = [node];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const neighbor of adj.get(current) || []) {
        if (!visited.has(neighbor)) queue.push(neighbor);
      }
    }
  }
  return components;
}

/**
 * Generate a global graph of the most connected pages.
 */
function generateGlobalGraph(
  entries: WikiEntry[],
  maxNodes: number,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const titleMap = buildTitleMap(entries);
  const degrees = computeDegrees(entries, titleMap);

  // Sort by degree descending, take top-N
  const topEntries = entries
    .map((e) => ({ entry: e, degree: degrees.get(e.title.toLowerCase()) || 0 }))
    .sort((a, b) => b.degree - a.degree)
    .slice(0, maxNodes);

  const selectedTitles = new Set(topEntries.map((t) => t.entry.title.toLowerCase()));
  const nodes: GraphNode[] = topEntries.map((t, i) => ({
    id: `N${i}`,
    title: t.entry.title,
    path: t.entry.relativePath,
    tags: t.entry.tags,
    linkCount: t.degree,
  }));

  // Build edges — only between selected nodes
  const edges: GraphEdge[] = [];
  const nodeTitleToId = new Map<string, string>();
  nodes.forEach((n) => nodeTitleToId.set(n.title.toLowerCase(), n.id));

  for (const t of topEntries) {
    const fromId = nodeTitleToId.get(t.entry.title.toLowerCase());
    if (!fromId) continue;
    for (const link of t.entry.links) {
      const target = titleMap.get(link.toLowerCase());
      const targetLower = target ? target.title.toLowerCase() : link.toLowerCase();
      const toId = nodeTitleToId.get(targetLower);
      if (toId) {
        edges.push({ from: fromId, to: toId, style: "explicit" });
      }
    }
  }

  return { nodes, edges };
}

/**
 * Generate an ego-graph centered on a specific page.
 */
function generateEgoGraph(
  entries: WikiEntry[],
  center: string,
  depth: number,
  maxNodes: number,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const titleMap = buildTitleMap(entries);
  const degrees = computeDegrees(entries, titleMap);

  // BFS from center
  const centerLower = center.toLowerCase();
  const centerEntry = titleMap.get(centerLower);
  if (!centerEntry) {
    return { nodes: [], edges: [] };
  }

  // Build adjacency list (bidirectional)
  const adj = new Map<string, Set<string>>();
  for (const entry of entries) {
    const key = entry.title.toLowerCase();
    if (!adj.has(key)) adj.set(key, new Set());
    for (const link of entry.links) {
      const target = titleMap.get(link.toLowerCase());
      const targetKey = target ? target.title.toLowerCase() : link.toLowerCase();
      adj.get(key)!.add(targetKey);
      if (!adj.has(targetKey)) adj.set(targetKey, new Set());
      adj.get(targetKey)!.add(key);
    }
  }

  // BFS up to `depth` hops
  const visited = new Map<string, number>(); // title → distance
  const queue: Array<{ title: string; dist: number }> = [
    { title: centerEntry.title.toLowerCase(), dist: 0 },
  ];
  visited.set(centerEntry.title.toLowerCase(), 0);

  while (queue.length > 0) {
    const { title, dist } = queue.shift()!;
    if (dist >= depth) continue;

    const neighbors = adj.get(title) || new Set();
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.set(neighbor, dist + 1);
        queue.push({ title: neighbor, dist: dist + 1 });
      }
    }
  }

  // Collect selected entries, cap at maxNodes (center first, then by distance)
  const selectedTitles = new Set<string>();
  for (let d = 0; d <= depth && selectedTitles.size < maxNodes; d++) {
    for (const [title, dist] of visited) {
      if (dist === d && selectedTitles.size < maxNodes) {
        selectedTitles.add(title);
      }
    }
  }

  // Build nodes
  const nodes: GraphNode[] = [];
  const nodeTitleToId = new Map<string, string>();
  let idx = 0;
  for (const title of selectedTitles) {
    const entry = titleMap.get(title);
    if (!entry) continue;
    const id = `N${idx}`;
    nodes.push({
      id,
      title: entry.title,
      path: entry.relativePath,
      tags: entry.tags,
      linkCount: degrees.get(title) || 0,
    });
    nodeTitleToId.set(title, id);
    idx++;
  }

  // Build edges
  const edges: GraphEdge[] = [];
  for (const entry of entries) {
    const fromTitle = entry.title.toLowerCase();
    if (!selectedTitles.has(fromTitle)) continue;
    const fromId = nodeTitleToId.get(fromTitle);
    if (!fromId) continue;

    for (const link of entry.links) {
      const target = titleMap.get(link.toLowerCase());
      const toTitle = target ? target.title.toLowerCase() : link.toLowerCase();
      if (!selectedTitles.has(toTitle)) continue;
      const toId = nodeTitleToId.get(toTitle);
      if (toId) {
        edges.push({ from: fromId, to: toId, style: "explicit" });
      }
    }
  }

  return { nodes, edges };
}

/**
 * Generate a tag-filtered subgraph.
 */
function generateTagGraph(
  entries: WikiEntry[],
  tag: string,
  maxNodes: number,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const titleMap = buildTitleMap(entries);
  const degrees = computeDegrees(entries, titleMap);
  const tagLower = tag.toLowerCase();

  // Filter entries by tag
  const tagged = entries
    .filter((e) => e.tags.some((t) => t.toLowerCase() === tagLower))
    .sort((a, b) => (degrees.get(b.title.toLowerCase()) || 0) - (degrees.get(a.title.toLowerCase()) || 0))
    .slice(0, maxNodes);

  const selectedTitles = new Set(tagged.map((e) => e.title.toLowerCase()));

  const nodes: GraphNode[] = [];
  const nodeTitleToId = new Map<string, string>();
  tagged.forEach((entry, i) => {
    const id = `N${i}`;
    nodes.push({
      id,
      title: entry.title,
      path: entry.relativePath,
      tags: entry.tags,
      linkCount: degrees.get(entry.title.toLowerCase()) || 0,
    });
    nodeTitleToId.set(entry.title.toLowerCase(), id);
  });

  const edges: GraphEdge[] = [];
  for (const entry of tagged) {
    const fromId = nodeTitleToId.get(entry.title.toLowerCase());
    if (!fromId) continue;
    for (const link of entry.links) {
      const target = titleMap.get(link.toLowerCase());
      const toTitle = target ? target.title.toLowerCase() : link.toLowerCase();
      if (!selectedTitles.has(toTitle)) continue;
      const toId = nodeTitleToId.get(toTitle);
      if (toId) {
        edges.push({ from: fromId, to: toId, style: "explicit" });
      }
    }
  }

  return { nodes, edges };
}

/**
 * Escape a title for use in Mermaid node labels.
 */
function escapeMermaidLabel(title: string): string {
  return title.replace(/"/g, "'").replace(/[<>]/g, "");
}

/**
 * Generate Mermaid diagram code from nodes and edges.
 * Supports different edge styles for explicit links vs auto-discovered associations.
 */
function generateMermaid(
  nodes: GraphNode[],
  edges: GraphEdge[],
  centerTitle?: string,
): string {
  if (nodes.length === 0) {
    return "graph LR\n  empty[\"No nodes to display\"]";
  }

  const lines: string[] = ["graph LR"];

  // Collect all unique tags for coloring
  const allTags = new Set<string>();
  for (const node of nodes) {
    for (const tag of node.tags) {
      allTags.add(tag);
    }
  }
  const tagList = [...allTags].sort();
  const tagColorMap = new Map<string, string>();
  tagList.forEach((tag, i) => {
    tagColorMap.set(tag, TAG_COLORS[i % TAG_COLORS.length]);
  });

  // Node definitions
  for (const node of nodes) {
    const label = escapeMermaidLabel(node.title);
    lines.push(`  ${node.id}["${label}"]`);
  }

  // Edge definitions with style-specific syntax
  for (const edge of edges) {
    const style = edge.style || "explicit";
    switch (style) {
      case "strong":
        // Thick line for strong associations (score > 0.8)
        lines.push(`  ${edge.from} ==> ${edge.to}`);
        break;
      case "semantic":
        // Dashed line for semantic associations
        lines.push(`  ${edge.from} -.-> ${edge.to}`);
        break;
      case "temporal":
        // Wavy line for temporal associations
        lines.push(`  ${edge.from} ~~> ${edge.to}`);
        break;
      case "explicit":
      default:
        // Solid line for explicit wikilinks
        lines.push(`  ${edge.from} --> ${edge.to}`);
        break;
    }
  }

  // Style nodes by tag (use first tag's color)
  const centerLower = centerTitle?.toLowerCase();
  for (const node of nodes) {
    const isCenter = node.title.toLowerCase() === centerLower;
    if (isCenter) {
      // Center node gets a distinct highlight
      lines.push(`  style ${node.id} fill:#bbdefb,stroke:#1565c0,stroke-width:2px`);
    } else if (node.tags.length > 0) {
      const color = tagColorMap.get(node.tags[0]) || "#f5f5f5";
      lines.push(`  style ${node.id} fill:${color}`);
    }
  }

  // Add legend for mixed edge types
  const hasExplicit = edges.some((e) => (e.style || "explicit") === "explicit");
  const hasAssociation = edges.some(
    (e) => e.style === "semantic" || e.style === "strong" || e.style === "temporal",
  );
  if (hasExplicit && hasAssociation) {
    lines.push("");
    lines.push('  subgraph Legend[" "]');
    lines.push('    L1["Explicit link: -->"]');
    lines.push('    L2["Strong assoc: ==>"]');
    lines.push('    L3["Semantic: -.->"]');
    lines.push('    L4["Temporal: ~~>"]');
    lines.push("  end");
  }

  return lines.join("\n");
}

/**
 * WikiGraph — generates graph data and Mermaid diagrams from wiki structure.
 * Optionally integrates with AssociationEngine for auto-discovered edges.
 */
export class WikiGraph {
  private associationEngine: AssociationEngine | null = null;

  constructor(private indexer: WikiIndexer) {}

  /**
   * Attach an AssociationEngine for related-mode graphs.
   */
  setAssociationEngine(engine: AssociationEngine): void {
    this.associationEngine = engine;
  }

  /**
   * Generate a graph based on options.
   */
  generate(options: GraphOptions = {}): GraphData {
    const entries = this.indexer.getEntries();
    if (entries.length === 0) {
      return {
        nodes: [],
        edges: [],
        mermaid: "graph LR\n  empty[\"Wiki is empty\"]",
        stats: { nodes: 0, edges: 0, components: 0 },
      };
    }

    const maxNodes = options.maxNodes ?? 30;
    let result: { nodes: GraphNode[]; edges: GraphEdge[] };

    if (options.tag) {
      result = generateTagGraph(entries, options.tag, maxNodes);
    } else if (options.center) {
      const depth = options.depth ?? 2;
      result = generateEgoGraph(entries, options.center, depth, maxNodes);
    } else {
      result = generateGlobalGraph(entries, maxNodes);
    }

    // If related mode is enabled, add association edges
    let associationEdgeCount = 0;
    if (options.related && this.associationEngine) {
      const assocEdges = this.addAssociationEdges(
        result.nodes,
        entries,
        options.minAssociationScore ?? 0.5,
      );
      result.edges.push(...assocEdges);
      associationEdgeCount = assocEdges.length;
    }

    const { nodes, edges } = result;
    const mermaid = generateMermaid(nodes, edges, options.center);

    // Count components
    const nodeIds = new Set(nodes.map((n) => n.id));
    const components = countComponents(nodeIds, edges);

    return {
      nodes,
      edges,
      mermaid,
      stats: {
        nodes: nodes.length,
        edges: edges.length,
        components,
        associationEdges: associationEdgeCount > 0 ? associationEdgeCount : undefined,
      },
    };
  }

  /**
   * Add association edges between existing graph nodes.
   */
  private addAssociationEdges(
    nodes: GraphNode[],
    entries: WikiEntry[],
    minScore: number,
  ): GraphEdge[] {
    if (!this.associationEngine) return [];

    // Ensure association graph is built
    const identity = resolveSessionIdentity("cli");
    if (!this.associationEngine.isCacheValid()) {
      this.associationEngine.buildGraph(identity);
    }

    const allAssocEdges = this.associationEngine.getEdges();
    const nodeTitleToId = new Map<string, string>();
    for (const node of nodes) {
      nodeTitleToId.set(node.title.toLowerCase(), node.id);
    }

    // Build a set of existing explicit edges to avoid duplicates
    const existingEdges = new Set<string>();
    for (const node of nodes) {
      const entry = entries.find(
        (e) => e.title.toLowerCase() === node.title.toLowerCase(),
      );
      if (entry) {
        for (const link of entry.links) {
          const targetId = nodeTitleToId.get(link.toLowerCase());
          if (targetId) {
            existingEdges.add(`${node.id}-${targetId}`);
            existingEdges.add(`${targetId}-${node.id}`);
          }
        }
      }
    }

    const result: GraphEdge[] = [];
    const maxAssocEdges = Math.max(nodes.length * 2, 10); // Cap to keep graph readable
    for (const assocEdge of allAssocEdges) {
      if (assocEdge.score < minScore) continue;
      if (result.length >= maxAssocEdges) break; // Already have enough

      const fromId = nodeTitleToId.get(assocEdge.source.toLowerCase());
      const toId = nodeTitleToId.get(assocEdge.target.toLowerCase());

      if (!fromId || !toId) continue;
      if (fromId === toId) continue; // Skip self-loops
      if (existingEdges.has(`${fromId}-${toId}`)) continue;

      // Determine style based on score
      const style: GraphEdge["style"] =
        assocEdge.score >= 0.8
          ? "strong"
          : assocEdge.type === "temporal"
            ? "temporal"
            : "semantic";

      result.push({
        from: fromId,
        to: toId,
        style,
        score: assocEdge.score,
      });
    }

    return result;
  }
}
