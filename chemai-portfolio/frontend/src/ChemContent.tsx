import katex from "katex";
import "katex/dist/katex.min.css";
import "./chem-content.css";

export function FormulaText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\$[^$]+\$)/g).map((part, i) => {
        if (!part.startsWith("$") || !part.endsWith("$"))
          return <span key={i}>{part}</span>;
        try {
          const html = katex.renderToString(part.slice(1, -1), {
            trust: false,
            throwOnError: false,
            maxSize: 10,
            maxExpand: 300,
            macros: {},
            strict: "ignore",
            output: "htmlAndMathml",
          });
          return (
            <span
              key={i}
              className="formula"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return (
            <span key={i} title="公式暂无法排版，保留原文">
              {part}
            </span>
          );
        }
      })}
    </>
  );
}

export type QuestionContent = {
  title: string;
  question_type: string;
  stem: string;
  choices: string[];
  answer: string;
  analysis: string;
  issues: string[];
  reviewed_materials: boolean;
  assets: string[];
  tables: string[][][];
};
export function QuestionPreview({
  content,
  answers = false,
}: {
  content: QuestionContent;
  answers?: boolean;
}) {
  return (
    <div className="question-preview">
      <p>
        <FormulaText text={content.stem} />
      </p>
      {content.choices.map((x, i) => (
        <p key={i}>
          <b>{"ABCDEFGH"[i]}.</b> <FormulaText text={x} />
        </p>
      ))}
      {content.tables.map((table, i) => (
        <div className="content-table-scroll" key={i}>
          <table>
            <tbody>
              {table.map((row, j) => (
                <tr key={j}>
                  {row.map((cell, k) => (
                    <td key={k}>
                      <FormulaText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {content.assets.map((id) => (
        <img
          key={id}
          src={`/api/teacher/question-assets/${encodeURIComponent(id)}`}
          alt="本题核对图片"
        />
      ))}
      {answers && (
        <div className="answer-basis">
          <b>参考答案：{content.answer}</b>
          <p>
            <FormulaText text={content.analysis} />
          </p>
        </div>
      )}
    </div>
  );
}
