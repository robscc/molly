/**
 * Clipboard image reader — reads image data from system clipboard.
 *
 * Platform support:
 *   - macOS:  osascript (native AppleScript)
 *   - Linux:  xclip or xsel
 *   - Windows: PowerShell
 */
import { execFile } from "node:child_process";
import { writeFile, readFile, stat, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { promisify } from "node:util";
import { createHash } from "node:crypto";

const execFileAsync = promisify(execFile);

/** Supported image extensions */
const IMAGE_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".tiff", ".tif", ".svg",
]);

/** Result of a clipboard read or file attach operation */
export interface AttachedImage {
  /** Absolute path to the saved image */
  filePath: string;
  /** Original filename (or "clipboard.png") */
  fileName: string;
  /** File size in bytes */
  size: number;
}

function getPlatform(): "macos" | "linux" | "windows" | "unknown" {
  switch (process.platform) {
    case "darwin": return "macos";
    case "linux": return "linux";
    case "win32": return "windows";
    default: return "unknown";
  }
}

/** Ensure the uploads directory exists */
export async function ensureUploadsDir(dataDir: string): Promise<string> {
  const uploadsDir = join(dataDir, "uploads");
  if (!existsSync(uploadsDir)) {
    await mkdir(uploadsDir, { recursive: true });
  }
  return uploadsDir;
}

// ─── macOS (osascript) ───

async function macosHasImage(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", "clipboard info"]);
    return stdout.includes("PNGf") || stdout.includes("JPEG") || stdout.includes("TIFF");
  } catch {
    return false;
  }
}

async function macosReadImage(uploadsDir: string): Promise<AttachedImage | null> {
  const ts = Date.now();
  const outputPath = join(uploadsDir, `clipboard-${ts}.png`);

  // AppleScript that writes clipboard PNG to a file
  const script = `
try
  set imgData to the clipboard as «class PNGf»
  set fp to open for access POSIX file "${outputPath}" with write permission
  write imgData to fp
  close access fp
  return "ok"
on error errMsg
  try
    close access POSIX file "${outputPath}"
  end try
  return "error:" & errMsg
end try`;

  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script.trim()]);
    if (stdout.trim().startsWith("ok")) {
      const fileStat = await stat(outputPath);
      if (fileStat.size > 0) {
        return {
          filePath: outputPath,
          fileName: `clipboard-${ts}.png`,
          size: fileStat.size,
        };
      }
    }
  } catch {
    // osascript may exit non-zero
  }

  // Clean up on failure
  try {
    const { unlink } = await import("node:fs/promises");
    await unlink(outputPath);
  } catch { /* ignore */ }
  return null;
}

// ─── Linux (xclip / xsel) ───

async function linuxHasImage(): Promise<boolean> {
  try {
    await execFileAsync("xclip", ["-selection", "clipboard", "-t", "image/png", "-o"]);
    return true;
  } catch { /* not available or no image */ }

  try {
    await execFileAsync("xsel", ["--clipboard", "--output"]);
    return true;
  } catch { /* not available */ }

  return false;
}

async function linuxReadImage(uploadsDir: string): Promise<AttachedImage | null> {
  const ts = Date.now();
  const outputPath = join(uploadsDir, `clipboard-${ts}.png`);

  // Try xclip first
  try {
    const { stdout } = await execFileAsync("xclip", [
      "-selection", "clipboard", "-t", "image/png", "-o",
    ], { encoding: "buffer", maxBuffer: 50 * 1024 * 1024 });

    if (Buffer.isBuffer(stdout) && stdout.length > 8) {
      // Check PNG magic bytes
      const isPng = stdout[0] === 0x89 && stdout[1] === 0x50;
      if (isPng) {
        await writeFile(outputPath, stdout);
        return { filePath: outputPath, fileName: `clipboard-${ts}.png`, size: stdout.length };
      }
    }
  } catch { /* xclip not available or no image */ }

  return null;
}

// ─── Windows (PowerShell) ───

async function windowsReadImage(uploadsDir: string): Promise<AttachedImage | null> {
  const ts = Date.now();
  const outputPath = join(uploadsDir, `clipboard-${ts}.png`);

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$clip = [System.Windows.Forms.Clipboard]::GetImage()
if ($clip -ne $null) {
  $clip.Save("${outputPath.replace(/\\/g, "\\\\")}")
  Write-Output "ok"
} else {
  Write-Output "no_image"
}`;

  try {
    const { stdout } = await execFileAsync("powershell.exe", ["-Command", psScript.trim()]);
    if (stdout.trim() === "ok") {
      const fileStat = await stat(outputPath);
      if (fileStat.size > 0) {
        return { filePath: outputPath, fileName: `clipboard-${ts}.png`, size: fileStat.size };
      }
    }
  } catch { /* powershell not available */ }

  return null;
}

// ─── Public API ───

/**
 * Check if the system clipboard contains an image.
 */
export async function clipboardHasImage(): Promise<boolean> {
  switch (getPlatform()) {
    case "macos": return macosHasImage();
    case "linux": return linuxHasImage();
    default: return false;
  }
}

/**
 * Read an image from the system clipboard and save to uploads dir.
 * Returns null if no image on clipboard or platform not supported.
 */
export async function readClipboardImage(uploadsDir: string): Promise<AttachedImage | null> {
  switch (getPlatform()) {
    case "macos": return macosReadImage(uploadsDir);
    case "linux": return linuxReadImage(uploadsDir);
    case "windows": return windowsReadImage(uploadsDir);
    default: return null;
  }
}

/**
 * Attach a local image file — validates and copies to uploads dir.
 */
export async function attachImageFile(
  filePath: string,
  uploadsDir: string,
): Promise<AttachedImage> {
  // Resolve ~ to home directory
  const resolved = filePath.startsWith("~")
    ? join(process.env.HOME || "", filePath.slice(1))
    : filePath;

  if (!existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }

  const ext = extname(resolved).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file type: ${ext}. Supported: ${[...IMAGE_EXTENSIONS].join(", ")}`);
  }

  const fileStat = await stat(resolved);
  if (!fileStat.isFile()) {
    throw new Error("Path is not a file");
  }

  // Copy to uploads dir with a unique name
  const hash = createHash("md5").update(`${Date.now()}-${resolved}`).digest("hex").slice(0, 8);
  const destName = `${hash}-${basename(resolved)}`;
  const destPath = join(uploadsDir, destName);
  const content = await readFile(resolved);
  await writeFile(destPath, content);

  return {
    filePath: destPath,
    fileName: basename(resolved),
    size: content.length,
  };
}

/**
 * Format file size for display (e.g., "45.2 KB").
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
