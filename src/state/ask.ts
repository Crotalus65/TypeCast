import { create } from "zustand";

export interface Choice {
  id: string;
  label: string;
  look?: "primary" | "danger";
}
export interface Question {
  title: string;
  text: string;
  /** Extra lines, such as file names. Shown in a box that scrolls. */
  lines?: string[];
  choices: Choice[];
}
interface Asking extends Question {
  answer: (id: string | null) => void;
}
export const useAsk = create<{ asking: Asking | null }>(() => ({ asking: null }));

/** Resolves to the chosen id, or to null for Cancel. */
export function ask(question: Question): Promise<string | null> {
  useAsk.getState().asking?.answer(null);
  return new Promise((resolve) => {
    const answer = (id: string | null) => {
      useAsk.setState({ asking: null });
      resolve(id);
    };
    useAsk.setState({ asking: { ...question, answer } });
  });
}
export async function confirm(
  title: string,
  text: string,
  action: string,
  look: Choice["look"] = "primary",
  lines?: string[],
): Promise<boolean> {
  return (await ask({ title, text, lines, choices: [{ id: "yes", label: action, look }] })) === "yes";
}
