/**
 * The language the answer must be in, said right before the question: small local models otherwise drift
 * (an English question once got a Spanish answer). Russian and English are named; anything else is "the
 * language of the question".
 */
export function questionLanguage(question: string): 'Russian' | 'English' | undefined {
  const letters = question.match(/\p{L}/gu) ?? []
  if (!letters.length) return undefined
  const cyr = letters.filter((c) => /\p{Script=Cyrillic}/u.test(c)).length
  if (cyr / letters.length >= 0.3) return 'Russian'
  const ascii = letters.every((c) => /[A-Za-z]/.test(c))
  const english = /\b(the|how|what|why|when|where|which|who|is|are|do|does|can|should|i|my|to|of|in|for|and|with|without)\b/i
  return ascii && english.test(question) ? 'English' : undefined
}

export function answerLanguageLine(question: string): string {
  const lang = questionLanguage(question)
  // one form of address (12-30 phone run 10: «Приложи чистую ткань … и надавите сильно»). On the model, the bleeding
  // question: «ты» in 8 of 24 answers, 2 of 24 with this sentence. Its examples are no first-aid verbs: with «приложите»
  // («apply») 4 of 16 answers said «не давите слишком сильно», against 1 of 16 without the sentence; with these, 2 of 24
  // as without it
  if (lang === 'Russian')
    return 'ANSWER LANGUAGE: Russian. Write the whole answer in Russian (Отвечай только по-русски), even if the passages are in English. К человеку в этом чате обращайся на «вы» во всём ответе: «сделайте», «возьмите», «проверьте» — не «сделай».'
  if (lang === 'English') return 'ANSWER LANGUAGE: English. Write the whole answer in English.'
  return 'ANSWER LANGUAGE: the language of the question below. Write the whole answer in that language.'
}
