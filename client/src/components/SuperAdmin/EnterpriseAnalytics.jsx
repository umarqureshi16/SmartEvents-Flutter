import React from 'react';
import { BarChart3, Download } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { formatMoney, fromBase } from '../../utils/money';

const compact = (usd) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(fromBase(usd));

const money = (n) => formatMoney(n);

/**
 * Platform revenue pipeline.
 * Previously shipped with a hardcoded six-month array; now driven by
 * GET /super-admin/revenue-series and GET /super-admin/stats.
 */
const EnterpriseAnalytics = ({ series = [], stats = {}, onExport }) => {
    const hasData = series.some(d => d.revenue > 0 || d.bookings > 0);

    return (
        <div className="glass p-6 rounded-3xl border-border space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                <div>
                    <h3 className="text-xl font-bold text-fg flex items-center gap-2">
                        <BarChart3 className="text-brand" size={20} /> Revenue Pipeline
                    </h3>
                    <p className="text-xs text-muted mt-1">
                        Confirmed and completed bookings over the last six months
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => onExport?.(series)}
                    disabled={!hasData}
                    className="px-4 py-2 rounded-xl bg-fg/5 border border-border text-[10px] font-bold text-fg hover:bg-surface/10 transition-all uppercase tracking-widest flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    <Download size={12} /> Export CSV
                </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                <MiniStat label="Gross Volume" value={money(stats.revenue)} />
                <MiniStat label="Registered Users" value={(stats.totalUsers ?? 0).toLocaleString()} />
                <MiniStat label="Closed Deals" value={(stats.closedDeals ?? 0).toLocaleString()} />
                <MiniStat label="Avg. Deal Value" value={money(stats.averageDealValue)} />
            </div>

            <div className={`${hasData ? 'h-[300px]' : ''} w-full pt-6`}>
                {!hasData ? (
                    <div className="flex flex-col items-center justify-center text-center rounded-2xl border border-dashed border-border gap-2 py-6 px-4">
                        <BarChart3 size={28} className="text-muted" />
                        <div>
                            <p className="text-sm font-bold text-fg">No confirmed revenue yet</p>
                            <p className="text-xs text-muted mt-1">
                                Revenue appears here once bookings are accepted.
                            </p>
                        </div>
                    </div>
                ) : (
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={series}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                            <XAxis dataKey="name" stroke="rgba(255,255,255,0.3)" fontSize={10} axisLine={false} tickLine={false} />
                            <YAxis yAxisId="money" stroke="rgba(255,255,255,0.3)" fontSize={10} axisLine={false} tickLine={false} tickFormatter={compact} width={56} />
                            <YAxis yAxisId="count" orientation="right" allowDecimals={false} stroke="rgba(255,255,255,0.3)" fontSize={10} axisLine={false} tickLine={false} width={30} />
                            <Tooltip
                                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                                contentStyle={{
                                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                                    border: '1px solid rgba(255,255,255,0.1)',
                                    borderRadius: '16px'
                                }}
                                formatter={(value, name) => [name === 'Revenue' ? money(value) : value, name]}
                            />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar yAxisId="money" dataKey="revenue" name="Revenue" fill="#6366f1" radius={[6, 6, 0, 0]} barSize={32} />
                            <Bar yAxisId="count" dataKey="bookings" name="Bookings" fill="#10B981" radius={[6, 6, 0, 0]} barSize={32} />
                        </BarChart>
                    </ResponsiveContainer>
                )}
            </div>
        </div>
    );
};

const MiniStat = ({ label, value }) => (
    <div className="space-y-1">
        <p className="text-[10px] uppercase font-bold text-muted tracking-tighter">{label}</p>
        <span className="text-2xl font-black text-fg">{value}</span>
    </div>
);

export default EnterpriseAnalytics;
