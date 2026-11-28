import { validCategory } from "./categories.js";
import { validDate, scoreValue, today } from "./domain.js";

// Empty fields are allowed and become reviewable records, as in the domain rules.
export function recordInputErrors(input, badDateInput = false) {
  const errors = {};
  if (badDateInput || (input.date && !validDate(input.date)))
    errors.date = "実在する日付を入力してください。";
  if (input.title.length > 1000)
    errors.title = "曲名は1000文字以内で入力してください。";
  if (input.artist.length > 1000)
    errors.artist = "アーティストは1000文字以内で入力してください。";
  if (input.category !== undefined && !validCategory(input.category))
    errors.category = "カテゴリを選び直してください。";
  try {
    scoreValue(input.score);
  } catch (error) {
    errors.score = error.message;
  }
  return errors;
}

export const entryDate = (existing, localToday = today()) =>
  existing ? existing.sungDate || "" : localToday;
