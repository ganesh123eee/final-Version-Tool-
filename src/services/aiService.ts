export interface ExtractedQuestionItem {
  id: string;
  text: string;
  type: 'mcq' | 'true_false' | 'short_answer' | 'descriptive' | 'rating' | 'multi_select' | 'file_upload';
  options?: string[];
  correctAnswer?: string | string[];
  marks: number;
  missingAnswer?: boolean;
}

export interface ExtractedTemplateDraft {
  name: string;
  description: string;
  instructions: string;
  skillCategory: string;
  duration: number;
  difficulty: 'easy' | 'medium' | 'hard';
  passMark: number;
  totalMarks: number;
  questions: ExtractedQuestionItem[];
  sourceFileName: string;
  missingAnswerCount: number;
}

export const MAX_QUESTION_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateQuestionDocumentFile(file: File): string | null {
  if (!file) return 'Please select a file to upload.';
  const nameLower = file.name.toLowerCase();
  if (nameLower.endsWith('.doc')) {
    return 'Legacy .doc format is not supported. Please convert to .docx or .pdf and try again.';
  }
  if (!nameLower.endsWith('.docx') && !nameLower.endsWith('.pdf')) {
    return 'Unsupported file type. Only Word (.docx) and PDF (.pdf) files are allowed.';
  }
  if (file.size === 0) {
    return 'The selected file is empty (0 bytes). Please choose a valid document.';
  }
  if (file.size > MAX_QUESTION_UPLOAD_BYTES) {
    return 'File size exceeds the 10 MB limit. Please upload a smaller document.';
  }
  return null;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function extractQuestionsFromDocument(file: File): Promise<ExtractedTemplateDraft> {
  const validationError = validateQuestionDocumentFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const base64Data = await readFileAsBase64(file);
  const mimeType =
    file.type ||
    (file.name.toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

  const response = await fetch('/api/templates/parse-questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType,
      base64Data
    })
  });

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    // non-JSON response fallback
  }

  if (!response.ok) {
    throw new Error(payload?.error || `Failed to extract questions (HTTP ${response.status}).`);
  }

  return payload as ExtractedTemplateDraft;
}
