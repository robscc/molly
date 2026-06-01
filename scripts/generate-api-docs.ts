/**
 * Auto-generate API reference documentation from TypeScript types.
 *
 * Parses:
 *   - src/shared/protocol.ts  → exported interfaces, type aliases, enums
 *   - src/server/routes.ts    → REST API endpoints
 *   - src/shared/protocol.ts  → WebSocket message types
 *
 * Outputs: docs/api-reference.md
 *
 * Usage: npx tsx scripts/generate-api-docs.ts
 */

import * as ts from "typescript";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PROTOCOL_FILE = path.join(ROOT, "src/shared/protocol.ts");
const ROUTES_FILE = path.join(ROOT, "src/server/routes.ts");
const OUTPUT_FILE = path.join(ROOT, "docs/api-reference.md");

// ─── TypeScript AST helpers ───────────────────────────────────────────

function createProgram(files: string[]): ts.Program {
  return ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
    jsx: ts.JsxEmit.ReactJSX,
  });
}

function getSourceFile(program: ts.Program, filePath: string): ts.SourceFile {
  const sf = program.getSourceFile(filePath);
  if (!sf) throw new Error(`Cannot parse ${filePath}`);
  return sf;
}

function getJsDoc(node: ts.Node): string {
  const docs = ts.getJSDocCommentsAndTags(node);
  const parts: string[] = [];
  for (const doc of docs) {
    if (ts.isJSDoc(doc)) {
      const comment = doc.comment;
      if (typeof comment === "string") parts.push(comment);
      else if (comment) {
        parts.push(comment.map((c: any) => c.text || "").join(""));
      }
    }
  }
  return parts.join("\n").trim();
}

function typeToString(node: ts.TypeNode | undefined, checker: ts.TypeChecker): string {
  if (!node) return "unknown";
  const text = node.getText();
  // Clean up complex generic displays
  return text.replace(/\s+/g, " ").trim();
}

// ─── Extract interfaces and types from protocol.ts ────────────────────

interface PropertyInfo {
  name: string;
  type: string;
  optional: boolean;
  doc: string;
}

interface InterfaceInfo {
  name: string;
  kind: "interface" | "type" | "enum";
  doc: string;
  properties: PropertyInfo[];
  rawType?: string; // for type aliases (union types, etc.)
}

function extractTypes(program: ts.Program, sourceFile: ts.SourceFile): InterfaceInfo[] {
  const checker = program.getTypeChecker();
  const results: InterfaceInfo[] = [];

  function visit(node: ts.Node) {
    if (!ts.isExportDeclaration(node) && !hasExportModifier(node)) {
      // Only process exported declarations
      if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) {
        if (!hasExportModifier(node)) return;
      }
    }

    if (ts.isInterfaceDeclaration(node) && hasExportModifier(node)) {
      const info: InterfaceInfo = {
        name: node.name.text,
        kind: "interface",
        doc: getJsDoc(node),
        properties: [],
      };

      for (const member of node.members) {
        if (ts.isPropertySignature(member)) {
          const propName = member.name.getText();
          const propType = typeToString(member.type, checker);
          const optional = !!member.questionToken;
          const doc = getJsDoc(member);
          info.properties.push({ name: propName, type: propType, optional, doc });
        }
      }

      results.push(info);
    }

    if (ts.isTypeAliasDeclaration(node) && hasExportModifier(node)) {
      const info: InterfaceInfo = {
        name: node.name.text,
        kind: "type",
        doc: getJsDoc(node),
        properties: [],
        rawType: typeToString(node.type, checker),
      };

      // For union types of object literals, extract the discriminator
      if (ts.isUnionTypeNode(node.type)) {
        for (const unionMember of node.type.types) {
          if (ts.isTypeLiteralNode(unionMember)) {
            const props: PropertyInfo[] = [];
            for (const member of unionMember.members) {
              if (ts.isPropertySignature(member)) {
                props.push({
                  name: member.name.getText(),
                  type: typeToString(member.type, checker),
                  optional: !!member.questionToken,
                  doc: getJsDoc(member),
                });
              }
            }
            // Use the "type" field as the variant name
            const typeProp = props.find((p) => p.name === "type");
            const variantName = typeProp ? `\`${typeProp.type}\`` : "variant";
            info.properties.push({
              name: variantName,
              type: "object",
              optional: false,
              doc: props
                .filter((p) => p.name !== "type")
                .map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.type}`)
                .join(", "),
            });
          }
        }
      }

      results.push(info);
    }

    ts.forEachChild(node, visit);
  }

  ts.forEachChild(sourceFile, visit);
  return results;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  return modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

// ─── Extract routes from routes.ts ────────────────────────────────────

interface RouteInfo {
  method: string;
  path: string;
  description: string;
  queryParams?: string[];
  bodyType?: string;
  responseType?: string;
}

function extractRoutes(program: ts.Program, sourceFile: ts.SourceFile): RouteInfo[] {
  const routes: RouteInfo[] = [];
  const methods = new Set(["get", "post", "put", "delete", "patch"]);

  function visit(node: ts.Node) {
    // Match: app.get("/path", handler) or app.post("/path", handler)
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isPropertyAccessExpression(expr) && methods.has(expr.name.text)) {
        const method = expr.name.text.toUpperCase();
        const args = node.arguments;

        if (args.length >= 1 && ts.isStringLiteral(args[0])) {
          const routePath = args[0].text;

          // Extract description from preceding comments or inline
          const description = extractRouteDescription(node, sourceFile);

          // Extract query params from handler body
          const queryParams = extractQueryParams(node);

          // Extract body type for POST/PUT/PATCH
          const bodyType = extractBodyType(node);

          // Try to determine response type from type annotations
          const responseType = extractResponseType(node);

          routes.push({
            method,
            path: routePath,
            description,
            queryParams: queryParams.length > 0 ? queryParams : undefined,
            bodyType,
            responseType,
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  ts.forEachChild(sourceFile, visit);
  return routes;
}

function extractRouteDescription(node: ts.Node, sourceFile: ts.SourceFile): string {
  // Look for preceding comments
  const fullText = sourceFile.getFullText();
  const startPos = node.getFullStart();
  const leadingComments = ts.getLeadingCommentRanges(fullText, startPos);

  if (leadingComments) {
    for (const range of leadingComments) {
      const comment = fullText.slice(range.pos, range.end).trim();
      // Single-line comment
      if (comment.startsWith("//")) {
        return comment.replace(/^\/\/\s*/, "").trim();
      }
      // Block comment
      if (comment.startsWith("/*")) {
        return comment
          .replace(/^\/\*\*?\s*/, "")
          .replace(/\s*\*\/$/, "")
          .replace(/^\s*\*\s?/gm, "")
          .trim();
      }
    }
  }

  return "";
}

function extractQueryParams(node: ts.CallExpression): string[] {
  const params: string[] = [];
  const text = node.getText();

  // Match c.req.query("paramName")
  const queryRegex = /c\.req\.query\(["']([^"']+)["']\)/g;
  let match;
  while ((match = queryRegex.exec(text)) !== null) {
    params.push(match[1]);
  }

  return [...new Set(params)];
}

function extractBodyType(node: ts.CallExpression): string | undefined {
  const text = node.getText();

  // Match: const body: SomeType = await c.req.json()
  // or: const { field1, field2 } = body
  const bodyRegex = /const\s+(?:body|{\s*([^}]+)\s*})\s*(?::\s*(\w+))?\s*=\s*await\s+c\.req\.json\(\)/;
  const match = bodyRegex.exec(text);
  if (match) {
    if (match[2]) return match[2]; // explicit type annotation
    if (match[1]) return `{ ${match[1].trim()} }`; // destructured
  }

  // Match: await c.req.json() without type
  if (text.includes("c.req.json()")) {
    return "JSON body";
  }

  return undefined;
}

function extractResponseType(node: ts.CallExpression): string | undefined {
  const text = node.getText();

  // Look for explicit type annotations like: const response: SomeType = ...
  const responseRegex = /const\s+response\s*:\s*(\w+)/;
  const match = responseRegex.exec(text);
  if (match) return match[1];

  // Look for c.json(someVar) where someVar has a type annotation
  const jsonRegex = /c\.json\(\s*(\w+)\s*\)/;
  const jsonMatch = jsonRegex.exec(text);
  if (jsonMatch && jsonMatch[1] !== "true" && jsonMatch[1] !== "false") {
    // Try to find the variable declaration with type
    const varRegex = new RegExp(`const\\s+${jsonMatch[1]}\\s*:\\s*(\\w+)`);
    const varMatch = varRegex.exec(text);
    if (varMatch) return varMatch[1];
  }

  return undefined;
}

// ─── Markdown generation ──────────────────────────────────────────────

function generateMarkdown(types: InterfaceInfo[], routes: RouteInfo[]): string {
  const lines: string[] = [];

  lines.push("# API Reference");
  lines.push("");
  lines.push("> Auto-generated from TypeScript types. Do not edit manually.");
  lines.push(">");
  lines.push("> Run `npm run docs:api` to regenerate.");
  lines.push("");

  // ─── REST API ───
  lines.push("## REST API");
  lines.push("");
  lines.push("Base URL: `http://localhost:7890`");
  lines.push("");

  // Group routes by category
  const categories: Record<string, RouteInfo[]> = {};
  for (const route of routes) {
    const parts = route.path.split("/").filter(Boolean);
    const category = parts.length > 1 ? parts[1] : parts[0] || "root";
    if (!categories[category]) categories[category] = [];
    categories[category].push(route);
  }

  for (const [category, catRoutes] of Object.entries(categories)) {
    lines.push(`### ${capitalize(category)}`);
    lines.push("");

    for (const route of catRoutes) {
      const methodBadge = methodIcon(route.method);
      lines.push(`#### ${methodBadge} \`${route.path}\``);
      lines.push("");
      if (route.description) {
        lines.push(route.description);
        lines.push("");
      }

      const details: string[] = [];

      if (route.queryParams && route.queryParams.length > 0) {
        details.push(`**Query Parameters:** ${route.queryParams.map((p) => `\`${p}\``).join(", ")}`);
      }
      if (route.bodyType) {
        details.push(`**Request Body:** \`${route.bodyType}\``);
      }
      if (route.responseType) {
        details.push(`**Response:** \`${route.responseType}\``);
      }

      if (details.length > 0) {
        lines.push(...details.map((d) => `- ${d}`));
        lines.push("");
      }
    }
  }

  // ─── WebSocket Protocol ───
  lines.push("---");
  lines.push("");
  lines.push("## WebSocket Protocol");
  lines.push("");
  lines.push("Endpoint: `ws://localhost:7890/ws`");
  lines.push("");

  // Client messages
  const clientMsg = types.find((t) => t.name === "ClientMessage");
  if (clientMsg) {
    lines.push("### Client → Server Messages");
    lines.push("");
    renderUnionType(clientMsg, lines);
  }

  // Server messages
  const serverMsg = types.find((t) => t.name === "ServerMessage");
  if (serverMsg) {
    lines.push("### Server → Client Messages");
    lines.push("");
    renderUnionType(serverMsg, lines);
  }

  // ─── Data Types ───
  lines.push("---");
  lines.push("");
  lines.push("## Data Types");
  lines.push("");

  // Skip WebSocket message types, show the rest
  const skipTypes = new Set(["ClientMessage", "ServerMessage"]);
  for (const type of types) {
    if (skipTypes.has(type.name)) continue;

    if (type.kind === "interface") {
      lines.push(`### \`${type.name}\``);
      lines.push("");
      if (type.doc) {
        lines.push(type.doc);
        lines.push("");
      }
      if (type.properties.length > 0) {
        lines.push("| Property | Type | Required | Description |");
        lines.push("|----------|------|----------|-------------|");
        for (const prop of type.properties) {
          const req = prop.optional ? "No" : "Yes";
          const doc = prop.doc ? prop.doc.replace(/\n/g, " ") : "";
          lines.push(`| \`${prop.name}\` | \`${prop.type}\` | ${req} | ${doc} |`);
        }
        lines.push("");
      }
    } else if (type.kind === "type") {
      lines.push(`### \`${type.name}\``);
      lines.push("");
      if (type.doc) {
        lines.push(type.doc);
        lines.push("");
      }
      if (type.rawType && type.rawType.length < 200) {
        lines.push("```typescript");
        lines.push(`type ${type.name} = ${type.rawType};`);
        lines.push("```");
        lines.push("");
      }
      if (type.properties.length > 0) {
        lines.push("**Variants:**");
        lines.push("");
        for (const variant of type.properties) {
          lines.push(`- ${variant.name} — \`${variant.doc}\``);
        }
        lines.push("");
      }
    }
  }

  return lines.join("\n");
}

function renderUnionType(type: InterfaceInfo, lines: string[]) {
  if (type.properties.length > 0) {
    for (const variant of type.properties) {
      lines.push(`#### ${variant.name}`);
      lines.push("");
      lines.push(`\`${variant.doc}\``);
      lines.push("");
    }
  } else if (type.rawType) {
    lines.push("```typescript");
    lines.push(`type ${type.name} = ${type.rawType};`);
    lines.push("```");
    lines.push("");
  }
}

function methodIcon(method: string): string {
  const icons: Record<string, string> = {
    GET: "**GET**",
    POST: "**POST**",
    PUT: "**PUT**",
    DELETE: "**DELETE**",
    PATCH: "**PATCH**",
  };
  return icons[method] || method;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ─── Main ─────────────────────────────────────────────────────────────

function main() {
  console.log("📖 Generating API documentation...");

  // Ensure docs directory exists
  const docsDir = path.dirname(OUTPUT_FILE);
  if (!fs.existsSync(docsDir)) {
    fs.mkdirSync(docsDir, { recursive: true });
  }

  // Create TypeScript program
  const program = createProgram([PROTOCOL_FILE, ROUTES_FILE]);

  // Extract types from protocol.ts
  const protocolFile = getSourceFile(program, PROTOCOL_FILE);
  const types = extractTypes(program, protocolFile);
  console.log(`  ✓ Extracted ${types.length} types from protocol.ts`);

  // Extract routes from routes.ts
  const routesFile = getSourceFile(program, ROUTES_FILE);
  const routes = extractRoutes(program, routesFile);
  console.log(`  ✓ Extracted ${routes.length} routes from routes.ts`);

  // Generate markdown
  const markdown = generateMarkdown(types, routes);

  // Write output
  fs.writeFileSync(OUTPUT_FILE, markdown, "utf-8");
  console.log(`  ✓ Written to ${path.relative(ROOT, OUTPUT_FILE)}`);
  console.log(`  ${markdown.split("\n").length} lines generated`);
}

main();
