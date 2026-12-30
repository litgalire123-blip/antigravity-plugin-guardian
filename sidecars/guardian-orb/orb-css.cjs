'use strict';

const ORB_CSS = `
:host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
* { box-sizing: border-box; }
.orb {
  position: fixed; left: 0; top: 0; width: 28px; height: 28px; pointer-events: auto; cursor: grab; user-select: none; touch-action: none; will-change: transform;
}
.ball {
  width: 100%; height: 100%; border-radius: 999px;
  background: radial-gradient(circle at 34% 28%, #ffffff 0%, #f7f9fc 65%, #e3eaf4 100%);
  border: 1px solid rgba(15, 23, 42, 0.12);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.13), 0 1px 3px rgba(15, 23, 42, 0.08), inset 0 1px 1px rgba(255, 255, 255, 0.95);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.orb:hover .ball { transform: scale(1.09); box-shadow: 0 6px 18px rgba(15, 23, 42, 0.17), 0 2px 4px rgba(15, 23, 42, 0.09); }
.orb.dragging { cursor: grabbing; }
.orb.dragging .ball { transform: scale(1.12); transition: none; }
.orb.checking::after {
  content: ""; position: absolute; inset: -4px; border-radius: 999px;
  border: 1.5px solid rgba(59, 130, 246, 0.2); border-top-color: #3b82f6;
  animation: orb-spin 0.8s linear infinite;
}
.dot {
  display: none; position: absolute; top: -1px; right: -1px; width: 8px; height: 8px; border-radius: 999px;
  border: 1.5px solid #ffffff;
}
.orb[data-state="new"] .dot { display: block; background: #10b981; box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.25); }
.orb[data-state="update"] .dot { display: block; background: #3b82f6; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25); }
.orb[data-state="warn"] .dot { display: block; background: #ef4444; box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.25); }
.pill {
  position: fixed; pointer-events: auto; cursor: pointer; display: none; align-items: center; gap: 6px;
  padding: 5px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 500; color: #1e293b;
  background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(12px);
  border: 1px solid rgba(15, 23, 42, 0.09); box-shadow: 0 6px 20px rgba(15, 23, 42, 0.12);
}
.pill.show { display: inline-flex; }
.card {
  position: fixed; width: 292px; pointer-events: auto; display: none; flex-direction: column; gap: 8px;
  padding: 12px 13px; border-radius: 14px; color: #0f172a; font-size: 12px; line-height: 1.45;
  background: rgba(255, 255, 255, 0.96); backdrop-filter: blur(16px);
  border: 1px solid rgba(15, 23, 42, 0.09); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
}
.card.open { display: flex; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.title { font-weight: 600; font-size: 12.5px; display: flex; align-items: center; gap: 6px; }
.badge { width: 8px; height: 8px; border-radius: 999px; background: #94a3b8; flex: none; }
.badge.ok { background: #22c55e; } .badge.new { background: #10b981; } .badge.update { background: #3b82f6; } .badge.warn { background: #ef4444; }
.xbtn { border: none; background: transparent; color: #64748b; cursor: pointer; font-size: 15px; line-height: 1; padding: 2px 4px; border-radius: 6px; }
.xbtn:hover { background: rgba(15, 23, 42, 0.06); color: #0f172a; }
.summary { font-size: 11.5px; color: #475569; background: #f8fafc; border-radius: 8px; padding: 6px 8px; }
.list { display: flex; flex-direction: column; gap: 5px; max-height: 240px; overflow-y: auto; padding-right: 2px; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; padding: 2px 0; }
.row-l { display: flex; align-items: center; gap: 6px; min-width: 0; }
.st { width: 6px; height: 6px; border-radius: 999px; flex: none; }
.st.ok { background: #22c55e; } .st.err { background: #ef4444; }
.name { font-weight: 500; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.meta { color: #64748b; font-size: 11px; display: flex; align-items: center; gap: 5px; flex: none; }
.tag-new { background: #ecfdf5; color: #059669; border: 1px solid rgba(16, 185, 129, 0.25); font-size: 9.5px; font-weight: 700; padding: 0 5px; border-radius: 999px; line-height: 1.5; flex: none; }
.upd { border: none; background: #eff6ff; color: #2563eb; font-size: 10.5px; font-weight: 600; padding: 2px 6px; border-radius: 999px; cursor: pointer; }
.upd:hover { background: #dbeafe; }
.alerts { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-radius: 8px; background: #fef2f2; color: #b91c1c; font-size: 11px; max-height: 120px; overflow-y: auto; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-top: 6px; border-top: 1px solid rgba(15, 23, 42, 0.07); font-size: 11px; color: #64748b; }
.acts { display: flex; align-items: center; gap: 4px; }
.btn { border: 1px solid rgba(15, 23, 42, 0.1); background: #ffffff; color: #334155; font-size: 11px; padding: 3px 7px; border-radius: 7px; cursor: pointer; }
.btn:hover { background: #f1f5f9; }
.btn:disabled { opacity: 0.5; cursor: default; }
@keyframes orb-spin { to { transform: rotate(360deg); } }
`;

module.exports = { ORB_CSS };
