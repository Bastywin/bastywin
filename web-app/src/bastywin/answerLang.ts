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
  // one form of address (12-30 phone run 10: «Приложи чистую ткань … и надавите сильно»; on the model 3 of 8 answers
  // to the bleeding question mixed «ты» into «вы», 0 of 8 with this sentence; 4 of 15 and 0 of 15 over five questions)
  if (lang === 'Russian')
    return 'ANSWER LANGUAGE: Russian. Write the whole answer in Russian (Отвечай только по-русски), even if the passages are in English. К человеку в этом чате обращайся на «вы» во всём ответе: «приложите», «поднимите», «позвоните» — не «приложи».'
  if (lang === 'English') return 'ANSWER LANGUAGE: English. Write the whole answer in English.'
  return 'ANSWER LANGUAGE: the language of the question below. Write the whole answer in that language.'
}
