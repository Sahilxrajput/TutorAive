export interface SummaryResult {
  sessionId: string;
  title: string;
  overview: string;
  keyPoints: string[];
  topicsCovered: string[];
  generatedAt: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number; // index of correct option
  explanation: string;
}

export interface QuizResult {
  sessionId: string;
  questions: QuizQuestion[];
  generatedAt: string;
}

