import { UploadCloud, Eye, Network, ExternalLink } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { ThemeContext } from "../../theme-context";
import { useContext } from "react";
import { ASRModalShell } from "./ASRModalShell";

export function ASRSubmitModal() {
  const isOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const theme = useContext(ThemeContext) as "light" | "dark";
  const bodyTextCls = theme === "dark" ? "text-zinc-400" : "text-zinc-600";

  return (
    <ASRModalShell
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      title="Verify Your Send"
      subtitle="Pass or fail. Raw video audited in public."
      theme={theme}
      maxWidthClass="max-w-md"
    >
      <div className="p-4 sm:p-5 space-y-4">
        <div className="space-y-3.5">
          {/* Step 1 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-purple-500/15 text-purple-400"
                  : "bg-purple-500/10 text-purple-600"
              }`}
            >
              <Eye size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                1. Film Clean Proof
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Raw, uncut video (4K, 24–60fps preferred). Keep start/stop touches and every checkpoint clearly in frame.
              </p>
            </div>
          </div>

          {/* Step 2 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-amber-500/15 text-amber-400"
                  : "bg-amber-500/10 text-amber-600"
              }`}
            >
              <UploadCloud size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                2. Upload Raw Video
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Drop your uncut clip in the public{" "}
                <a
                  href="https://drive.google.com/drive/folders/1EPR8ZK09w8PtZ9XrC7N7lW7P8nPJ-anN?usp=sharing"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-purple-500 hover:text-purple-400 hover:underline focus-visible:underline outline-none"
                >
                  Apex Skill Run Google Drive
                </a>
                .
              </p>
            </div>
          </div>

          {/* Step 3 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-emerald-500/15 text-emerald-400"
                  : "bg-emerald-500/10 text-emerald-600"
              }`}
            >
              <Network size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                3. Post For Audit
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Share your details and video link in the{" "}
                <a
                  href="https://www.skool.com/apexmovement/share-verify-asr-clips-here"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-purple-500 hover:text-purple-400 hover:underline focus-visible:underline outline-none"
                >
                  Apex Skool
                </a>{" "}
                audit thread to land on the leaderboard.
              </p>
            </div>
          </div>
        </div>

        <a
          href="https://www.skool.com/apexmovement/share-verify-asr-clips-here"
          target="_blank"
          rel="noopener noreferrer"
          className="block outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-xl"
        >
          <div
            className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-mono text-xs font-black uppercase tracking-wider transition-transform active:scale-95 ${
              theme === "dark"
                ? "bg-white text-black hover:bg-zinc-200"
                : "bg-zinc-900 text-white hover:bg-zinc-800"
            }`}
          >
            VERIFY SEND ON APEX SKOOL
            <ExternalLink size={14} />
          </div>
        </a>
      </div>
    </ASRModalShell>
  );
}
