import {useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {observation} from "./capture-files.js";
import {compare, decodeFrame, windowFor} from "./capture-pixels.js";

function useFrames(a, b) {
  const cache = useRef(new Map());
  const [state, set] = useState({});
  useEffect(() => {
    let live = true;
    const tasks = [a, b].map(side => {
      const key = side.file ?? side.run.evidence + "/" + side.tick;
      if (!cache.current.has(key)) cache.current.set(key, decodeFrame(side));
      return cache.current.get(key);
    });
    for (const [key, task] of cache.current) if (!tasks.includes(task)) {
      cache.current.delete(key);
    }
    Promise.all(tasks).then(([left, right]) => {
      if (live) set({a, b, left, right});
    }).catch(error => { if (live) set({a, b, error: error.message}); });
    return () => { live = false; };
  }, [a, b]);
  return state.a === a && state.b === b ? state : {};
}

function ImagePanel({name, data, scale, stage, sync, inspect, details}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (data) ref.current.getContext("2d").putImageData(data, 0, 0);
  }, [data]);
  return <article>
    <h3>{name}</h3>
    <div className="cv-stage" ref={stage} onScroll={sync} tabIndex={0} aria-label={name}>
      {data && <canvas ref={ref} width={data.width} height={data.height}
        style={{width: data.width * scale, height: data.height * scale}}
        onPointerMove={inspect} onPointerLeave={() => inspect()}/>}
    </div>
    {details && <details><summary>{typeof details === "string" ? details : ["Observed state",
      details.status, details.recipe, details.resource, details.signal].filter(s => typeof s === "string").join(" · ")}</summary>
      <pre>{JSON.stringify(details, null, 2)}</pre></details>}
  </article>;
}

function Images({result, a, b, left, right, focus, mask, zoom}) {
  const {area, changed, peak} = result;
  const [ratio, setRatio] = useState(window.devicePixelRatio);
  const [fit, setFit] = useState(1);
  const [sample, setSample] = useState();
  const first = useRef(null), second = useRef(null);
  useLayoutEffect(() => {
    function resize() {
      if (!first.current.clientWidth) return;
      setRatio(window.devicePixelRatio);
      setFit(Math.min(first.current.clientWidth / area.width, first.current.clientHeight / area.height));
    }
    const observer = new ResizeObserver(resize);
    observer.observe(first.current);
    window.addEventListener("resize", resize);
    resize();
    return () => { observer.disconnect(); window.removeEventListener("resize", resize); };
  }, [area]);
  const scale = zoom ? zoom / ratio : fit;
  useLayoutEffect(() => {
    setSample(undefined);
    for (const {current: el} of [first, second]) {
      el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2);
    }
  }, [scale, area]);
  const sync = other => event => {
    const {scrollLeft, scrollTop} = event.currentTarget;
    const el = other.current;
    if (el.scrollLeft !== scrollLeft || el.scrollTop !== scrollTop) el.scrollTo(scrollLeft, scrollTop);
  };
  function inspect(event) {
    if (!event) return setSample(undefined);
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) * area.width / rect.width);
    const y = Math.floor((event.clientY - rect.top) * area.height / rect.height);
    const i = (y * area.width + x) * 4;
    const rgba = data => data.data.subarray(i, i + 4).join(", ");
    setSample(`(${x + area.x}, ${y + area.y})   A   ${rgba(result.left)}    B   ${rgba(result.right)}`);
  }
  const title = side => side.file && !side.file.render ? side.file.name + " · Unverified PNG" :
    (side.label || "Factorio") + " · " + (side.tick === "empty" ? "Background" : "Tick " + side.tick);
  return <>
    <div className="cv-metrics" role="status">
      <strong>{changed.toLocaleString()} changed pixel{changed === 1 ? "" : "s"}</strong>
      <span>Peak Δ {peak}</span><span>{area.width} × {area.height} px</span>
      <span>{a.run.scene.pixelsPerTile} px/tile</span>
      <span>{zoom ? zoom * 100 + "%" : "Fit · " + (fit * ratio * 100).toFixed(1) + "% · scaled"}</span>
    </div>
    <div className="cv-pair">
      <ImagePanel name={"A  /  " + title(a)} stage={first} sync={sync(second)} inspect={inspect}
        data={result.left} scale={scale} details={observation(left.frame, focus)}/>
      <ImagePanel name={mask ? "B − A  /  Changed pixels in orange" : "B  /  " + title(b)}
        stage={second} sync={sync(first)} inspect={inspect} data={mask ? result.mask : result.right}
        scale={scale} details={observation(right.frame, focus)}/>
    </div>
    <p className="cv-sample">{sample ?? "Point at a pixel to compare RGBA values. Scroll either panel to move both."}</p>
  </>;
}

export function CapturePanels({a, b, focus, tiles, tolerance, ...display}) {
  const {left, right, error} = useFrames(a, b);
  const result = useMemo(() => {
    if (!left) return;
    try {
      const area = windowFor(a.run.scene, b.run.scene, focus, tiles);
      return compare(left, right, area, tolerance);
    } catch (failure) { return {error: failure.message}; }
  }, [left, right, focus, tiles, tolerance, a, b]);
  if (error || result?.error) return <p role="alert">{error ?? result.error}</p>;
  if (!result) return <p role="status">Checking selected frames…</p>;
  return <Images {...{a, b, left, right, result, focus, ...display}}/>;
}
