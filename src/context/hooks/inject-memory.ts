import type { ContextHook } from "../types.js";
import { readPublicMemory } from "../../memory/public.js";

const injectMemory: ContextHook = async (state) => {
  const publicMemory = await readPublicMemory(state.config.dataDir);
  return { ...state, publicMemory };
};

export default injectMemory;
