/** The 12-27 Forta live test's conversation between two test accounts, first 25 lines (memory.test.ts). */
export const RUN1: Array<{ role: 'user' | 'assistant'; text: string }> = [
 {
  "role": "user",
  "text": "Привет! Что ты умеешь?"
 },
 {
  "role": "assistant",
  "text": "Привет! Я Бастивин, ваш ассистент, работающий на вашем компьютере.\n\nЯ могу выполнять множество задач:\n\n*   Отправлять и получать сообщения в Bastyon чате.\n*   Писать для вас различные тексты: электронные письма, сообщения, посты и многое другое.\n*   Выполнять поиск в интернете по вашим запросам.\n*   Помогать вам с организацией и выполнением других задач.\n\nПросто скажите, что вам нужно!"
 },
 {
  "role": "user",
  "text": "Как сделать воду из реки безопасной для питья? Сколько минут её нужно кипятить и чем её можно отфильтровать?"
 },
 {
  "role": "assistant",
  "text": "Для безопасной питьевой воды из реки:\n\nЕсли вода чистая, доведите её до сильного кипения на 1 минуту. Если вы находитесь выше 2000 м, кипятите 3 минуты.\n\nЕсли вода мутная, сначала отстоять её, затем слить муть. Затем прокипятите воду после фильтрации через ткань, песок и древесный уголь.\n\nБез огня можно использовать солнечную дезинфекцию: прозрачную ПЭТ-бутылку на прямом солнце в течение 6 часов. Если погода облачная, оставьте на 2 дня.\n\nТакже можно использовать 2 капли отбеливателя без запаха (5-6%) на литр и подождать 30 минут. Или использовать таблетки для обеззараживания по инструкции."
 },
 {
  "role": "user",
  "text": "А если нет огня, как тогда быть?"
 },
 {
  "role": "assistant",
  "text": "Без огня можно использовать солнечную дезинфекцию. Используйте прозрачную ПЭТ-бутылку. Поместите её на прямое солнце на протяжении 6 часов. Если погода облачная, оставьте её на 2 дня.\n\nТакже можно использовать 2 капли отбеливателя без запаха (5-6%) на литр воды и подождать 30 минут. Или используйте таблетки для обеззараживания по инструкции."
 },
 {
  "role": "user",
  "text": "Find a used Toyota RAV under $15,000 in Denver. Search for 5 minutes."
 },
 {
  "role": "assistant",
  "text": "Task started: I'm searching the web for up to 15 min and collecting results in the card below. First results appear in a few minutes. You can keep chatting, stop it or change the time at any moment; at the end I'll write the best options."
 },
 {
  "role": "user",
  "text": "What is the capital of Australia, and how many people live there?"
 },
 {
  "role": "assistant",
  "text": "The capital of Australia is Canberra. It is the smallest capital city in the world, and the population is approximately 450,000 people."
 },
 {
  "role": "user",
  "text": "Что сейчас с моей задачей? Уже что-нибудь нашлось?"
 },
 {
  "role": "assistant",
  "text": "Я всё ещё ищу подержанные Toyota RAV4 в Денвере по цене до 15 000 долларов. Пожалуйста, подождите ещё немного, я сейчас проверю результаты."
 },
 {
  "role": "assistant",
  "text": "Done: «Find a used Toyota RAV under $15,000 in Denver. Search for 5 minutes.»\n\nNothing meets every condition (used Toyota RAV, under $15,000).\nClosest, but the page does not confirm everything:\n1. 2010 Toyota RAV4 Limited — $6,199 · 273,207 mi. · Longmont, CO · far cheaper than the others, check the page: a misread price, damage or a bait · not confirmed: used Toyota RAV · the link opens the site's list: find it there by its name — https://www.cars.com/shopping/toyota-rav4/denver-co/price-under-10000/\n2. 2007 Toyota RAV4 — $7,694 · 164,616 · Denver, CO · not confirmed: used Toyota RAV · the link opens the site's list: find it there by its name — https://www.cargurus.com/Cars/s-Used-Toyota-RAV4-Under-15000-Denver-d306_spt378_L3898\n3. 2010 Toyota RAV4 Limited I4 FWD — $7,793 · 191,884 mi · Englewood, CO · not confirmed: used Toyota RAV · the link opens the site's list: find it there by its name — https://www.cars.com/shopping/toyota-rav4/denver-co/price-under-10000/\nSearches: 2, pages read: 38."
 },
 {
  "role": "user",
  "text": "А какой из найденных вариантов самый дешевый?"
 },
 {
  "role": "assistant",
  "text": "Самый дешевый вариант, который я нашел, это 2007 Toyota RAV4 за 7 694 доллара."
 },
 {
  "role": "user",
  "text": "Translate into Russian. The meeting is moved to Friday at 10 in the morning."
 },
 {
  "role": "assistant",
  "text": "Встреча перенесена на пятницу в 10 утра."
 },
 {
  "role": "user",
  "text": "Найди клиентов для моей пекарни в Казани: торты на заказ для офисов и свадеб"
 },
 {
  "role": "assistant",
  "text": "Запускаю поиск клиентов. Сначала определю, кто у вас покупает: проверьте профиль в карточке и нажмите «Начать» (можно что угодно поправить). Клиенты будут появляться в карточке по мере поиска, а здесь можно продолжать разговор."
 },
 {
  "role": "assistant",
  "text": "Готово: «Найди клиентов для моей пекарни в Казани: торты на заказ для офисов и свадеб»\n\nНайдено: сообществ для поста: 13.\nСообщества: Подслушано Казань (Казань); Подслушано Казань (Казань); @kazan_podslushano (Казань) и ещё 10.\nНе нашлось: людей, которые сами ищут такую услугу.\nЛюди спрашивают внутри этих чатов и групп: вступите в них и отвечайте на вопросы.\nЗаказчики ищут исполнителя и сами — на площадках заказов: Авито Услуги, Профи.ру. Профиль там с ценами и фото работ приносит заявки; в этом поиске эти площадки не проверялись."
 },
 {
  "role": "user",
  "text": "Кто из найденных самый перспективный и почему?"
 },
 {
  "role": "assistant",
  "text": "Самым перспективным кажется чат «Подслушано Казань (Казань)» и «Подслушано Казань (Казань)».\n\nПочему:\n1.  **Локальность:** Это чаты, где люди из Казани ищут услуги именно в вашем городе. Это снижает затраты на доставку и позволяет работать только с местными клиентами.\n2.  **Целевая аудитория:** В таких чатах часто обсуждаются события, где нужны торты (свадьбы, корпоративы), и люди готовы обсуждать заказ напрямую.\n3.  **Прямой контакт:** Вы можете предложить свои услуги напрямую, что позволяет быстро закрыть сделки.\n\nНачните с активного участия в этих чатах, отвечая на вопросы, и предлагайте свои услуги."
 },
 {
  "role": "user",
  "text": "Напомни коротко, что ты советовал про воду, если нет огня?"
 },
 {
  "role": "assistant",
  "text": "Если нет огня, я бы посоветовал использовать холодную воду. Она подойдет для многих целей, например, для охлаждения продуктов или для некоторых видов очистки."
 },
 {
  "role": "user",
  "text": "And the RAV4 search: which car did you find for the lowest price?"
 }
]
