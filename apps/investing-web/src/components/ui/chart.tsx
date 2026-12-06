import type { ComponentProps, ReactNode } from "react";
import { ResponsiveContainer, Tooltip } from "recharts";
import { cn } from "../../lib/utils";

export function ChartContainer({
  className,
  children,
  ...props
}: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("h-[280px] w-full", className)} {...props}>
      <ResponsiveContainer width="100%" height="100%">
        {children as never}
      </ResponsiveContainer>
    </div>
  );
}

/** Axis tick props for every chart: muted text readable on the dark panel. */
export const axisTick = { fontSize: 11, fill: "hsl(var(--muted-foreground))" } as const;

export function ChartTooltip(props: ComponentProps<typeof Tooltip>) {
  return <Tooltip cursor={{ stroke: "hsl(var(--border))" }} {...props} />;
}
