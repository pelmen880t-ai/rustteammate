import React from 'react';
import { ShieldAlert, VolumeX, Radio, ArrowRight } from 'lucide-react';

export default function AlarmOverlay({ alarm, onAck, onMuteSiren, sirenMuted, onOpenDevices }) {
  if (!alarm) return null;

  return (
    <div className="fixed inset-x-0 top-0 z-50 p-3 sm:p-4 pointer-events-none">
      <div className="max-w-2xl mx-auto pointer-events-auto rounded-2xl border-2 border-red-500 bg-red-950/95 text-white shadow-2xl shadow-red-900/60 p-4 animate-pulse-fast">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-red-600 text-white shrink-0">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-red-600 text-white">
                <Radio className="w-3 h-3" /> Тревога Smart Alarm
              </span>
              {alarm.test && (
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-white/15 text-red-100">
                  Тест
                </span>
              )}
            </div>
            <h2 className="text-lg font-extrabold mt-1 truncate">{alarm.title}</h2>
            <p className="text-sm text-red-100 mt-0.5">{alarm.message}</p>
            {alarm.server && (
              <p className="text-xs text-red-200/80 mt-1 truncate">Сервер: {alarm.server}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 mt-4">
          {!sirenMuted && (
            <button
              type="button"
              onClick={onMuteSiren}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/15 hover:bg-white/25 transition"
            >
              <VolumeX className="w-4 h-4" />
              Тише сирену
            </button>
          )}
          <button
            type="button"
            onClick={onOpenDevices}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white/15 hover:bg-white/25 transition"
          >
            Пульт турелей
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onAck}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-white text-red-900 hover:bg-red-100 transition shadow"
          >
            Принято / Отбой
          </button>
        </div>
      </div>
    </div>
  );
}
