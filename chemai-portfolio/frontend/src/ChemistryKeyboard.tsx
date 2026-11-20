import type { RefObject } from "react";
const symbols = ["⇌", "Δ", "↑", "↓", "→", "H₂O", "Fe³⁺", "H⁺", "OH⁻", "₂", "₃", "₄", "⁺", "⁻"];
export function ChemistryKeyboard({ field, value, change, disabled }: { field: RefObject<HTMLTextAreaElement | null>; value: string; change: (value: string) => void; disabled: boolean }) {
  return <div className="chemistry-keyboard" role="group" aria-label="化学符号快捷输入">{symbols.map(symbol => <button key={symbol} type="button" aria-label={"插入" + symbol} disabled={disabled || value.length + symbol.length - ((field.current?.selectionEnd || 0) - (field.current?.selectionStart || 0)) > 2000} onMouseDown={e => e.preventDefault()} onClick={() => {
    const input = field.current; if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd;
    change(value.slice(0, start) + symbol + value.slice(end));
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + symbol.length, start + symbol.length); });
  }}>{symbol}</button>)}</div>;
}
