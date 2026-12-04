import type { ReactNode } from "react";
import { ManualScreenshot } from "@/components/public/manual-screenshot";
import {
  manualBodyClass,
  manualLinkClass,
  manualSectionHeadingClass,
  manualStepHeadingClass,
} from "@/components/public/manual-prose";
import { cn } from "@/lib/utils";

const SKEYDB_POSSES_URL = "https://skeydb.com/database/posses";
const SKEYDB_COLLECTION_URL = "https://skeydb.com/collection";

const stepNumberClass =
  "flex size-7 shrink-0 items-center justify-center rounded-full bg-[rgb(184_148_32)] text-sm font-semibold text-[var(--mt-cream,#fff8f0)]";

const ctaClass =
  "inline-flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors";

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={manualLinkClass}
    >
      {children}
    </a>
  );
}

export function PrimordiaChaosGuide() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h2 className={manualSectionHeadingClass}>Primordia Chaos on SKeyDB</h2>
        <p className={manualBodyClass}>
          SKeyDB scales Posse stats for Primordia Chaos using your Realm
          Mastery, and how many Posses you own. Set those up once and the site
          shows the final numbers for every Posse.
        </p>
      </div>

      <ol className="space-y-6">
        <li className="space-y-3">
          <div className="flex items-center gap-2">
            <span className={stepNumberClass} aria-hidden="true">
              1
            </span>
            <h3 className={manualStepHeadingClass}>Open the Posse database</h3>
          </div>
          <p className={manualBodyClass}>
            Go to the{" "}
            <ExternalLink href={SKEYDB_POSSES_URL}>Posse database</ExternalLink>{" "}
            and click the gear icon on any Posse to open its settings.
          </p>
        </li>

        <li className="space-y-3">
          <div className="flex items-center gap-2">
            <span className={stepNumberClass} aria-hidden="true">
              2
            </span>
            <h3 className={manualStepHeadingClass}>
              Set account level and realm
            </h3>
          </div>
          <p className={manualBodyClass}>
            Set your Account Level, check Primordia: Chaos, and enter your Realm
            Mastery. Check Pure realm only when every Awakener on the team is
            Chaos or Primordia Chaos. Pure realm adds +250 to the Primordia
            bonus and doubles the utility Primordia rate, so leave it off for
            mixed teams.
          </p>
          <ManualScreenshot
            src="/screenshots/Primordia_Chaos_Settings.png"
            alt="SKeyDB Posse settings panel with Account Level, Primordia: Chaos and Pure realm checked, and Realm Mastery at 400"
          />
        </li>

        <li className="space-y-3">
          <div className="flex items-center gap-2">
            <span className={stepNumberClass} aria-hidden="true">
              3
            </span>
            <h3 className={manualStepHeadingClass}>Match your Posse count</h3>
          </div>
          <p className={manualBodyClass}>
            The number of Posses you own is part of the scaling too. Hover the
            highlighted stat to see the breakdown, then update the count on the
            Posses tab of your{" "}
            <ExternalLink href={SKEYDB_COLLECTION_URL}>Collection</ExternalLink>{" "}
            until it matches what you own.
          </p>
          <ManualScreenshot
            src="/screenshots/Number_Of_Posse.png"
            alt="SKeyDB stat tooltip showing Research per Posse, the bonus from 57 Posses, and the Primordia bonus from Realm Mastery"
          />
        </li>
      </ol>

      <aside className="max-w-3xl rounded-md border border-[rgb(184_148_32_/_0.45)] bg-[rgb(184_148_32_/_0.12)] px-4 py-3">
        <p className="text-sm leading-relaxed text-[var(--mt-ink)]">
          <span className="font-semibold">Tip:</span> You can check how much
          Realm Mastery you have mid combat by clicking and holding on your
          posse icon and scrolling down. This is the most accurate Realm Mastery
          value as it is after all the rounding.
        </p>
      </aside>

      <div className="flex flex-wrap gap-3">
        <a
          href={SKEYDB_POSSES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            ctaClass,
            "bg-[rgb(184_148_32)] text-[var(--mt-cream,#fff8f0)] shadow-sm hover:bg-[rgb(160_128_26)]",
          )}
        >
          Open SKeyDB Posses
        </a>
        <a
          href={SKEYDB_COLLECTION_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            ctaClass,
            "border border-[var(--mt-border)] text-[var(--mt-ink)] hover:bg-[rgb(255_245_235_/_0.7)]",
          )}
        >
          Open Collection
        </a>
      </div>
    </div>
  );
}
