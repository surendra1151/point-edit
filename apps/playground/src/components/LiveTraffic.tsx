import { useEffect, useRef } from "react";

/**
 * A live chart drawn on a <canvas> with requestAnimationFrame: something
 * Freeze has to stop, and a canvas the overlay should recognise but not patch.
 */
export default function LiveTraffic() {
  const canvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    let frame = 0;
    let t = 0;
    const draw = () => {
      t += 1;
      const { width, height } = el;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = "#6366f1";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= width; x += 4) {
        const y = height / 2 + Math.sin((x + t * 2) / 28) * height * 0.3 + Math.sin((x + t) / 9) * 4;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      el.dataset.frame = String(t);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Live traffic</h2>
        <span className="inline-flex items-center gap-2 text-sm text-slate-500">
          <span className="h-2 w-2 animate-ping rounded-full bg-indigo-500" /> Streaming
        </span>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <canvas ref={canvas} width={640} height={120} role="img" aria-label="Requests per second" className="h-30 w-full" />
      </div>
    </section>
  );
}
