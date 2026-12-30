import {useEffect, useMemo, useRef, useState} from "react";
import {openCaptures, placeKey, positions} from "./capture-files.js";
import {canRemember, directoryFiles, folderGrant} from "./capture-directory.js";
import {CapturePanels} from "./capture-panels.jsx";
import css from "./capture-viewer.css?inline";

function Side({name, captures, side, change}) {
  const {run, tick, file} = side;
  if (file) return <div className="cv-side"><p>{file.render ? file.name + " · Saved render · Tick " + tick :
    "External PNG · " + file.name + " · Unverified"}</p></div>;
  function step(n) { change({run, tick: run.ticks[run.ticks.indexOf(tick) + n]}); }
  return <div className="cv-side">
    <label>Capture {name}
      <select value={run.evidence} onChange={e => {
        const next = captures.find(c => c.evidence === e.target.value);
        change({run: next, tick: next.ticks.includes(tick) ? tick : next.ticks[0]});
      }}>{captures.map(c => <option key={c.evidence} value={c.evidence}>{c.label}</option>)}</select>
    </label>
    <label>Tick {name}
      <select value={tick} onChange={e => change({run, tick: e.target.value})}>
        {run.ticks.map(value => <option key={value}>{value}</option>)}
      </select>
    </label>
    <button aria-label={"Previous tick " + name} disabled={tick === run.ticks[0]} onClick={() => step(-1)}>‹</button>
    <button aria-label={"Next tick " + name} disabled={tick === run.ticks.at(-1)} onClick={() => step(1)}>›</button>
  </div>;
}

function Evidence({side, name}) {
  const {run, file} = side;
  return <div><b>{name} · {file ? "External PNG" : run.scene.name}</b>
    {file ? <p>{file.name} · {file.render ?? "No capture identity"}</p> : <>
      <p>Factorio {run.original.game} · Build {run.original.build ?? "unknown"} · Checksum {run.original.prototypeChecksum}</p>
      <p>{run.original.mods?.map(mod => mod.name).join(", ")}</p>
      <p>Request · {run.key}</p><p>Evidence · {run.evidence}</p>
    </>}
  </div>;
}

function Comparison({data}) {
  const {captures, runs, pairs} = data;
  const side = s => ({run: runs.get(s.evidence), tick: String(s.tick), label: String(s.label ?? ""), file: s.file});
  const [a, setA] = useState(() => pairs.length ? side(pairs[0].a) : {run: captures[0], tick: captures[0].ticks[0]});
  const [b, setB] = useState(() => pairs.length ? side(pairs[0].b)
    : {run: captures[0], tick: captures[0].ticks[1] ?? captures[0].ticks[0]});
  const [saved, select] = useState(pairs.length ? "0" : "");
  const [place, setPlace] = useState(() => pairs[0]?.focus ? placeKey(pairs[0].focus) : "");
  const [search, setSearch] = useState("");
  const [tiles, setTiles] = useState(7);
  const [zoom, setZoom] = useState(1);
  const [mask, setMask] = useState(false);
  const [tolerance, setTolerance] = useState(0);
  const attach = useRef(null);
  const places = useMemo(() => positions(a.run.scene), [a.run]);
  const focus = places.find(p => p.key === place);
  const preset = pairs[saved];
  const words = search.toLowerCase().trim().split(/\s+/);
  function openPair(value) {
    select(value);
    if (!value) return;
    const pair = pairs[value];
    setA(side(pair.a));
    setB(side(pair.b));
    setPlace(pair.focus ? placeKey(pair.focus) : "");
  }
  function manual(set, value) {
    select("");
    set(value);
  }
  return <>
    <div className="cv-tools">
      {pairs.length > 10 && <label>Filter comparisons<input type="search" value={search}
        placeholder="Pack or entity" onChange={e => setSearch(e.target.value)}/></label>}
      {pairs.length > 0 && <label className="cv-grow">Saved comparison
        <select value={saved} onChange={e => openPair(e.target.value)}>
          <option value="">Custom</option>
          {pairs.map(({label}, i) => (String(i) === saved || words.every(word => label.toLowerCase().includes(word)))
            && <option key={i} value={i}>{label}</option>)}
        </select>
      </label>}
      <label className="cv-grow">Entity · heading · position
        <select value={focus?.key ?? ""} onChange={e => manual(setPlace, e.target.value)}>
          <option value="">Whole scene</option>
          {places.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      </label>
      <label>Area<select value={tiles} disabled={!focus} onChange={e => setTiles(Number(e.target.value))}>
        {[1,3,5,7,9,13].map(n => <option key={n} value={n}>{n} × {n} tiles</option>)}
      </select></label>
    </div>
    <div className="cv-pair">
      <Side name="A" side={a} captures={captures} change={s => manual(setA, s)}/>
      <Side name="B" side={b} captures={captures} change={s => manual(setB, s)}/>
    </div>
    <div className="cv-tools">
      <div className="cv-group" aria-label="Zoom">{[0,1,2,4,8].map(n =>
        <button key={n} aria-pressed={zoom === n} onClick={() => setZoom(n)}>{n === 1 ? "1:1" : n ? n + "×" : "Fit"}</button>)}</div>
      <button aria-pressed={mask} onClick={() => setMask(!mask)}>Difference</button>
      <label className="cv-inline">Tolerance<select value={tolerance} onChange={e => setTolerance(Number(e.target.value))}>
        {[0,1,2,3,5,10,20].map(n => <option key={n}>{n}</option>)}
      </select></label>
      <input hidden type="file" aria-label="Comparison PNG" ref={attach} accept="image/png" onChange={e => {
        const file = e.target.files[0];
        if (file) manual(setB, {...a, file});
        e.target.value = "";
      }}/>
      <button className="cv-end" onClick={() => b.file ? manual(setB, a) : attach.current.click()}>
        {b.file ? "Remove PNG" : "Compare with PNG"}</button>
    </div>
    <CapturePanels {...{a, b, focus, tiles, zoom, mask, tolerance}}/>
    {typeof preset?.note === "string" && <p className="cv-note">{preset.note}</p>}
    <details><summary>Evidence and processing</summary>
      <div className="cv-pair"><Evidence side={a} name="A"/><Evidence side={b} name="B"/></div>
      <p>Selected capture PNGs and observations are checked against the local manifest before display.
        The original prototype dump and other frames are outside this check.</p>
      <p>The count covers the selected area, including background and neighboring artwork.
        Any displayed RGBA channel difference greater than the tolerance counts, regardless of zoom.</p>
      {preset?.work ? <pre>Reported work from comparison notes{String("\n")}{JSON.stringify(preset.work, null, 2)}</pre>
        : <p>Processing and reuse · Unmeasured</p>}
    </details>
  </>;
}

export function CaptureViewer({discover}) {
  const input = useRef(null), latest = useRef(0);
  const [view, show] = useState({});
  const [folder, setFolder] = useState();
  async function load(source) {
    const id = ++latest.current;
    show({loading: true});
    try {
      const data = await openCaptures(await source());
      if (id === latest.current) show({data, id});
    } catch (error) {
      if (id === latest.current) show(error.name === "AbortError" ? {} : {error: error.message});
    }
  }
  async function remember() {
    const dir = folder ?? await window.showDirectoryPicker({mode: "read"});
    if (folder) await dir.requestPermission({mode: "read"});
    const files = await directoryFiles(dir);
    if (!files.some(f => f.name === "manifest.json")) throw new Error("Choose the collection containing the captures directory.");
    if (!folder) {
      await folderGrant("save", dir);
      setFolder(dir);
    }
    return files;
  }
  async function forget() {
    latest.current++;
    show({});
    try { await folderGrant("forget"); setFolder(undefined); }
    catch (error) { show({error: error.message}); }
  }
  useEffect(() => {
    if (discover) void load(discover);
    else if (canRemember()) {
      const id = latest.current;
      folderGrant("read").then(dir => {
        if (!dir || latest.current !== id) return;
        setFolder(dir);
        void load(() => directoryFiles(dir));
      }).catch(() => {}); // Private browsing can disable storage. The folder picker still works.
    }
    return () => { latest.current++; };
  }, [discover]);
  function choose(event) {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (files.length) void load(() => files);
  }
  return <section className="cv" aria-label="Capture viewer">
    <style>{css}</style>
    <header>
      <div><small>ASSET LIBRARY   /   LOCAL FILES</small><h2>Capture viewer</h2></div>
      <input type="file" hidden webkitdirectory="" aria-label="Open capture folder" ref={input} onChange={choose}/>
      <div className="cv-group">
        {discover && <button onClick={() => load(discover)}>Refresh collection</button>}
        {!discover && canRemember() && <button onClick={() => load(remember)}
          title="Allow this browser to reopen a local collection on this site">
          {folder ? "Reconnect collection" : "Remember collection"}</button>}
        {folder && <button onClick={forget}>Forget collection</button>}
        <button className="cv-open" onClick={() => input.current.click()}>Open folder</button>
      </div>
    </header>
    <p>{view.data ? <b>{view.data.captures.length} capture set{view.data.captures.length === 1 ? "" : "s"}
      {" · "}{view.data.pairs.length} saved comparison{view.data.pairs.length === 1 ? "" : "s"}.</b> : "Choose a folder containing saved captures."}
      {" "}Files stay on this computer.</p>
    {view.loading && <p role="status">Reading manifests…</p>}
    {view.error && <p role="alert">{view.error}</p>}
    {view.data?.errors.map((reason, i) => <p key={i} role="alert">{reason}</p>)}
    {view.data ? <Comparison key={view.id} data={view.data}/> : !view.loading && <div className="cv-welcome">
      <h3>Compare saved frames at their original resolution</h3>
      <p>Open a capture directory, a proof folder or a collection of runs.
        Compare two ticks, inspect one entity or load a matching render from another application.</p>
      <p>Use 1:1 to check fine detail. Fit scales the preview and leaves pixel counts unchanged.</p>
    </div>}
  </section>;
}
