interface RawQuizOption {
  text: string;
  is_correct: boolean;
}

interface RawQuizItem {
  question: string;
  options: RawQuizOption[];
}

interface RawQuizData {
  quiz: RawQuizItem[];
}

export const parseQuizData = (rawData: unknown) => {
  try {
    if (typeof rawData !== "string") {
      throw new Error("Quiz data must be a JSON string");
    }

    const parsed = JSON.parse(rawData) as RawQuizData;
    return parsed.quiz.map((item: RawQuizItem, index: number) => ({
      id: index + 1,
      question: item.question,
      options: item.options.map((opt: RawQuizOption, i: number) => ({
        id: i,
        text: opt.text,
        isCorrect: opt.is_correct,
      })),
    }));
  } catch (error) {
    console.error("Invalid quiz data:", error);
    return [];
  }
};
