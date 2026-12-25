import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useReducedMotion } from 'framer-motion';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
const trendConfig: ChartConfig = {
  count: { label: 'Applications', color: 'hsl(var(--signal))' },
};

export default function ApplicationChart({
  series,
}: {
  series: Array<{ date: string; label: string; count: number }>;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <ChartContainer config={trendConfig} className="h-56 w-full">
      <AreaChart data={series} margin={{ left: 4, right: 8, top: 8, bottom: 0 }}>
        <defs>
          <linearGradient id="today-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-count)" stopOpacity={0.25} />
            <stop offset="100%" stopColor="var(--color-count)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          minTickGap={40}
          tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
        />
        <YAxis
          allowDecimals={false}
          domain={[0, 'auto']}
          width={28}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
        />
        <ChartTooltip
          cursor={{ stroke: 'hsl(var(--border))' }}
          content={<ChartTooltipContent indicator="line" />}
        />
        <Area
          type="monotone"
          isAnimationActive={!reduceMotion}
          dataKey="count"
          stroke="var(--color-count)"
          strokeWidth={2}
          fill="url(#today-trend-fill)"
          dot={false}
          activeDot={{ r: 4 }}
        />
      </AreaChart>
    </ChartContainer>
  );
}
