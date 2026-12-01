// Hebrew text for every error code (docs/ERROR_CODES.md). Users never see the server's English `message`, only these texts.
import type { ErrorCode } from '@grocery/shared';
import { ApiError } from './api-client';

const HEBREW: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'חלק מהפרטים שנשלחו אינם תקינים. בדקו אותם ונסו שוב.',
  BAD_REQUEST: 'הבקשה אינה תקינה. נסו שוב.',
  UNAUTHORIZED: 'פג תוקף החיבור. רעננו את העמוד ונסו שוב.',
  INVALID_CREDENTIALS: 'האימייל או הסיסמה שגויים.',
  NOT_FOUND: 'הפריט המבוקש לא נמצא.',
  EMAIL_TAKEN: 'כבר קיים חשבון עם האימייל הזה. נסו להתחבר.',
  RATE_LIMITED: 'נשלחו יותר מדי בקשות בזמן קצר. המתינו רגע ונסו שוב.',
  INTERNAL: 'אירעה שגיאה בשרת. נסו שוב בעוד רגע.',
  NOT_IMPLEMENTED: 'האפשרות הזו עדיין לא זמינה.',
  PROVIDER_UNAVAILABLE: 'מקור המחירים אינו זמין כרגע. נסו שוב בעוד כמה דקות.',
  GEOCODER_UNAVAILABLE: 'חיפוש הכתובות אינו זמין כרגע. נסו שוב, או השתמשו במיקום הנוכחי.',
  PROVIDER_RATE_LIMIT: 'מקור המחירים עמוס כרגע (מגבלת בקשות לדקה). המתינו כדקה ונסו שוב.',
  NETWORK: 'לא ניתן להתחבר לשרת. בדקו את החיבור לאינטרנט ונסו שוב.',
  TIMEOUT: 'השרת לא ענה בזמן. נסו שוב.',
  BAD_RESPONSE: 'התקבלה תשובה בפורמט לא צפוי מהשרת (ייתכן שהאפליקציה והשרת הם בגרסאות שונות).',
};

/** generic text for an error with no known code (never the raw English message) */
export const GENERIC_ERROR = 'משהו השתבש. נסו שוב.';

/** Hebrew text for any thrown value: by ApiError code, else the generic text */
export function errorText(e: unknown): string {
  if (e instanceof ApiError && e.code in HEBREW) return HEBREW[e.code as ErrorCode];
  return GENERIC_ERROR;
}

/** the error code of a thrown value, when it has one */
export const errorCode = (e: unknown): string | null => (e instanceof ApiError ? e.code : null);
