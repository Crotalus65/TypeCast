// Shows a sample in a font file, installed or not.
import { useEffect, useState } from "react";
import { ipc } from "../lib/ipc";

const loaded = new Map<string, Promise<string>>();
let count = 0;

function load(path: string, face: number): Promise<string> {
  const name = `tc-clean-${++count}`;
  const open = async (data: ArrayBuffer) => {
    const font = await new FontFace(name, data).load();
    document.fonts.add(font);
    return name;
  };
  return ipc
    .rawFont(path, face)
    .then(open)
    .catch(async () => open(await ipc.repairedFont(path, face)));
}

/** A family name to use in CSS, null while loading, or false if it can't be shown. */
export function useSample(path: string, face: number, stamp: string): string | null | false {
  const [family, setFamily] = useState<string | null | false>(null);
  useEffect(() => {
    const key = `${path}|${face}|${stamp}`;
    let wanted = loaded.get(key);
    if (!wanted) {
      wanted = load(path, face);
      loaded.set(key, wanted);
    }
    let current = true;
    setFamily(null);
    wanted.then(
      (name) => current && setFamily(name),
      () => current && setFamily(false),
    );
    return () => {
      current = false;
    };
  }, [path, face, stamp]);
  return family;
}
