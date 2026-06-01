import { attachImageFile, ensureUploadsDir, formatFileSize } from "../clipboard.js";
import type { CommandContext } from "./types.js";
import { sysMessage } from "./types.js";

/** /paste */
export function handlePaste(ctx: CommandContext) {
  ctx.handlePaste();
}

/** /attach <path> */
export function handleAttach(ctx: CommandContext) {
  const { args, dispatch, dataDir, addAttachment } = ctx;
  const filePath = args.join(" ");

  if (!filePath) {
    dispatch(sysMessage(
      "Usage: /attach <path-to-image>\n\n" +
      "Supported formats: PNG, JPG, GIF, WebP, BMP, TIFF, SVG\n\n" +
      "Example: /attach ~/Desktop/screenshot.png",
    ));
    return;
  }

  dispatch(sysMessage(`📎 Attaching ${filePath}...`));
  ensureUploadsDir(dataDir)
    .then((uploadsDir) => attachImageFile(filePath, uploadsDir))
    .then((img) => {
      addAttachment(img);
      dispatch(sysMessage(
        `✅ Image attached: ${img.fileName} (${formatFileSize(img.size)})\n` +
        `   ${img.filePath}\n\n` +
        `Type your message and press Enter to send with the image.`,
      ));
    })
    .catch((err) => dispatch(sysMessage(`❌ Failed to attach: ${err.message}`)));
}
