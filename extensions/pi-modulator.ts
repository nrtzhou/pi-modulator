import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installPiModulator } from "../src/pipeline.ts";

export default function piModulator(pi: ExtensionAPI): void {
  installPiModulator(pi);
}
