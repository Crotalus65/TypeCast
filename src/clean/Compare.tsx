// The files of a finding side by side, each with a sample in itself.
import { Fragment } from "react";
import type { Shown } from "./api";
import { useSample } from "./sample";
import { facts } from "./words";

export function Sample({ path, face, stamp }: { path: string; face: number; stamp: string }) {
  const family = useSample(path, face, stamp);
  if (family === false) return <p className="clean-sample-none">This one can’t be shown here.</p>;
  return (
    <div
      className="clean-sample"
      style={family ? { fontFamily: `"${family}"` } : { visibility: "hidden" }}
    >
      <p>AaBbGgQqRr 0123456789 &amp;@?!</p>
      <p>The quick brown fox jumps over the lazy dog. Il1| O0 “quotes” — dashes</p>
    </div>
  );
}

/** Long paths break after a folder, not in the middle of a name. */
export const breakable = (path: string) =>
  path.split("\\").map((part, i, all) => (
    <Fragment key={i}>
      {part}
      {i < all.length - 1 && (
        <>
          \
          <wbr />
        </>
      )}
    </Fragment>
  ));

export function Compare({ files, onReveal }: { files: Shown[]; onReveal: (path: string) => void }) {
  const rows = files.map(facts);
  const differs = (i: number) => new Set(rows.map((row) => row[i][1])).size > 1;
  return (
    <div className="compare">
      {files.map((file, n) => (
        <section className="compare-file" key={file.path}>
          {file.readable ? (
            <Sample path={file.path} face={file.face} stamp={`${file.size}-${file.modified}`} />
          ) : (
            <p className="clean-sample-none">No sample: there is no file to read.</p>
          )}
          <dl>
            {rows[n].map(
              ([label, value], i) =>
                value && (
                  <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd className={differs(i) ? "differs" : undefined}>{value}</dd>
                  </Fragment>
                ),
            )}
            <dt>File</dt>
            <dd>
              <button className="path" title="Show in File Explorer" onClick={() => onReveal(file.path)}>
                {breakable(file.path)}
              </button>
            </dd>
          </dl>
          {file.windows && <small>Came with Windows.</small>}
          {file.owner && <small>Installed by {file.owner}.</small>}
        </section>
      ))}
    </div>
  );
}
