declare module "marked-terminal" {
  import { Renderer } from "marked";

  interface TerminalRendererOptions {
    code?: (text: string, code: string) => string;
    blockquote?: (text: string) => string;
    heading?: (text: string, level: number) => string;
    list?: (body: string, ordered: boolean) => string;
    listitem?: (text: string) => string;
    paragraph?: (text: string) => string;
    strong?: (text: string) => string;
    em?: (text: string) => string;
    codespan?: (text: string) => string;
  }

  class TerminalRenderer extends Renderer {
    constructor(options?: TerminalRendererOptions);
  }

  export default TerminalRenderer;
}
