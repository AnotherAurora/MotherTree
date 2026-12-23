"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import {
  Anchor,
  BookOpen,
  CircleDot,
  Database,
  FlaskConical,
  Globe,
  PenLine,
  GitBranch,
  Heart,
  LayoutTemplate,
  Layers,
  ScrollText,
  Sparkles,
  Tags,
  Users,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { TableName } from "@/lib/database.types";
import { SIDEBAR_NAV_GROUPS, TABLE_CONFIG_MAP } from "@/lib/schema-config";

const ICONS: Partial<Record<TableName, ComponentType<{ className?: string }>>> = {
  tag: Tags,
  realm: Globe,
  realm_tag_manifestation: Layers,
  awakener: Sparkles,
  desire: Heart,
  desire_template: LayoutTemplate,
  awakener_tag_manifestation: Layers,
  tag_default_interaction: Zap,
  awakener_local_manifestation_interaction: GitBranch,
  desire_demand: Database,
  path: GitBranch,
  desire_anchored_awakener: Anchor,
  posse: Users,
  posse_tag_manifestation: Layers,
  wheel: CircleDot,
  wheel_tag_manifestation: Layers,
  covenant: ScrollText,
  covenant_stat_set: Layers,
  covenant_tag_manifestation: Layers,
  relic: Sparkles,
  relic_set: Layers,
  relic_tag_manifestation: Layers,
  relic_set_tag_manifestation: Layers,
};

function SidebarNavLink({
  href,
  active,
  icon: Icon,
  label,
}: {
  href: string;
  active: boolean;
  icon: ComponentType<{ className?: string }>;
  label: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
        active
          ? "bg-white text-zinc-950"
          : "text-zinc-300 hover:bg-zinc-900 hover:text-white",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{label}</span>
    </Link>
  );
}

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-zinc-950 text-zinc-100">
      <div className="border-b border-zinc-800 px-5 py-6">
        <Link href="/admin" className="block">
          <p className="text-xs uppercase tracking-[0.2em] text-zinc-400">
            MotherTree
          </p>
          <h1 className="mt-1 text-lg font-semibold text-white">
            Admin Dashboard
          </h1>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-3">
        <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wider text-zinc-500">
          Tools
        </p>
        <SidebarNavLink
          href="/simulator"
          active={pathname === "/simulator"}
          icon={FlaskConical}
          label="Recommendation Simulator Debugger"
        />
        <SidebarNavLink
          href="/path-carver"
          active={pathname === "/path-carver"}
          icon={PenLine}
          label="Path Carver"
        />
        <SidebarNavLink
          href="/kit-reader"
          active={pathname === "/kit-reader"}
          icon={BookOpen}
          label="Kit Reader"
        />

        {SIDEBAR_NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1 pt-4 text-xs font-medium uppercase tracking-wider text-zinc-500">
              {group.label}
            </p>
            {group.tables.map((tableName) => {
              const config = TABLE_CONFIG_MAP[tableName];
              if (config.sidebarHidden) return null;

              const href = `/tables/${tableName}`;
              const Icon = ICONS[tableName] ?? Database;

              return (
                <SidebarNavLink
                  key={tableName}
                  href={href}
                  active={pathname === href}
                  icon={Icon}
                  label={config.label}
                />
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-zinc-800 px-5 py-4 text-xs leading-relaxed text-zinc-500">
        <a
          href="https://github.com/AnotherAurora/MotherTree"
          target="_blank"
          rel="noopener noreferrer"
          className="text-zinc-400 underline-offset-2 hover:text-zinc-300 hover:underline"
        >
          Source on GitHub
        </a>
        <p className="mt-3">
          Data from{" "}
          <a
            href="https://github.com/dansa/SKeyDB"
            target="_blank"
            rel="noopener noreferrer"
            className="text-zinc-400 underline-offset-2 hover:text-zinc-300 hover:underline"
          >
            SKeyDB
          </a>
        </p>
        <p className="mt-1 text-zinc-600">CC BY-NC-SA 4.0</p>
      </div>
    </aside>
  );
}
