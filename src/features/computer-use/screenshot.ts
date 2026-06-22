import { execSync } from "node:child_process";
import { readFileSync, unlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Screenshot {
  data: string;
  /** Width of the image shown to the agent (agent uses these coordinates) */
  width: number;
  /** Height of the image shown to the agent */
  height: number;
  mimeType: "image/jpeg";
  sizeBytes: number;
  /**
   * Multiply agent coordinates by these to get OS logical screen coordinates.
   * e.g. agent says (512, 332) in a 1024×665 image → logical (756, 491) on a
   * Retina 2x display with logical resolution 1512×982.
   */
  scaleX: number;
  scaleY: number;
}

/**
 * Get the OS logical screen resolution (points, not physical pixels).
 * This is what osascript / cliclick expect for mouse coordinates.
 */
function getLogicalResolution(): { w: number; h: number } {
  try {
    if (process.platform === "darwin") {
      const out = execSync(
        `osascript -e 'tell application "Finder" to get bounds of window of desktop'`,
        { stdio: "pipe" },
      ).toString().trim();
      // Returns "0, 0, 1512, 982" or "0, 0, w, h"
      const parts = out.split(",").map((s) => parseInt(s.trim()));
      if (parts.length === 4 && !isNaN(parts[2]) && !isNaN(parts[3])) {
        return { w: parts[2], h: parts[3] };
      }
    }
  } catch {
    // fall through
  }
  return { w: 1440, h: 900 };
}

/**
 * Take a screenshot of the entire screen.
 * Outputs JPEG for small payload. Returns scale factors so callers can map
 * agent image-coordinates → OS logical coordinates for mouse actions.
 * @param maxWidth  Max image width shown to agent. Default 1024.
 * @param quality   JPEG quality 1-100. Default 70.
 */
export async function takeScreenshot(
  maxWidth: number = 1024,
  quality: number = 70,
): Promise<Screenshot> {
  const ts = Date.now();
  const rawPng = join(tmpdir(), `cu-raw-${ts}.png`);
  const outJpeg = join(tmpdir(), `cu-out-${ts}.jpg`);
  try {
    if (process.platform === "darwin") {
      execSync(`screencapture -x -t png "${rawPng}"`, { stdio: "pipe" });
    } else {
      try {
        execSync(`scrot "${rawPng}"`, { stdio: "pipe" });
      } catch {
        execSync(`import -window root "${rawPng}"`, { stdio: "pipe" });
      }
    }

    // Physical pixel dimensions (what screencapture captures)
    let physW = 0;
    let physH = 0;
    if (process.platform === "darwin") {
      const out = execSync(`sips -g pixelWidth -g pixelHeight "${rawPng}"`, { stdio: "pipe" }).toString();
      physW = parseInt(out.match(/pixelWidth:\s*(\d+)/)?.[1] ?? "0");
      physH = parseInt(out.match(/pixelHeight:\s*(\d+)/)?.[1] ?? "0");
    }

    // Logical resolution (OS coordinate space for mouse actions)
    const logical = getLogicalResolution();

    // Image size shown to agent (≤ maxWidth, maintains aspect ratio)
    const imgW = Math.min(physW, maxWidth);
    const imgH = physW > 0 ? Math.round((physH * imgW) / physW) : physH;

    // Scale factors: agent coord × scale = logical screen coord
    const scaleX = logical.w / imgW;
    const scaleY = logical.h / imgH;

    execSync(
      `sips -s format jpeg -s formatOptions ${quality} -z ${imgH} ${imgW} "${rawPng}" --out "${outJpeg}"`,
      { stdio: "pipe" },
    );

    const data = readFileSync(outJpeg).toString("base64");
    return { data, width: imgW, height: imgH, mimeType: "image/jpeg", sizeBytes: data.length, scaleX, scaleY };
  } finally {
    if (existsSync(rawPng)) unlinkSync(rawPng);
    if (existsSync(outJpeg)) unlinkSync(outJpeg);
  }
}

/** Get current screen resolution without taking a screenshot. */
export function getScreenResolution(): { width: number; height: number } {
  if (process.platform === "darwin") {
    try {
      const out = execSync("system_profiler SPDisplaysDataType | grep Resolution", { stdio: "pipe" }).toString();
      const match = out.match(/(\d+)\s*x\s*(\d+)/);
      if (match) return { width: parseInt(match[1]), height: parseInt(match[2]) };
    } catch {
      // ignore
    }
  }
  return { width: 1920, height: 1080 };
}
