/**
 * Fernlight is an invented company that sells booking software to climbing gyms. Its feedback has lived in Canny
 * since 2019. Every person, gym, address and number is made up, and every address ends in .example.
 */
export const company = { name: 'Fernlight', canny: 'https://fernlight.canny.io', postalAddress: '4 Imaginary Quay, Testhaven' }
export const team = [
  { key: 'maren', name: 'Maren Solheim', role: 'owner' }, { key: 'dev', name: 'Dev Raghunathan', role: 'support' },
  { key: 'isa', name: 'Isabelle Fontaine', role: 'product' },
]
/** Settings that a person reads off the Canny screens. No export and no API object carries them. */
export const settings = {
  etaPublic: true,
  boards: {
    'feature-requests': { posting: 'everyone', comments: true, voteCounts: true, voters: false, anonymous: false },
    integrations: { posting: 'everyone', comments: true, voteCounts: true, voters: false, anonymous: true },
    'enterprise-asks': { posting: 'team', comments: true, voteCounts: true, voters: true, anonymous: false },
  },
  roadmap: { boards: ['feature-requests', 'integrations'], columns: ['under review', 'planned', 'in progress'] },
}
/** Canny status name to Penny's public status. "needs info" is a status that Fernlight added. */
export const statuses = { open: 'open', 'under review': 'under_review', 'needs info': 'under_review', planned: 'planned', 'in progress': 'in_progress', complete: 'shipped', closed: 'declined' }
export const boards = [
  { urlName: 'feature-requests', name: 'Feature Requests', isPrivate: false, privateComments: false, posts: 410, created: '2019-03-04T10:12:00.000Z' },
  { urlName: 'integrations', name: 'Integrations', isPrivate: false, privateComments: true, posts: 110, created: '2020-06-15T08:00:00.000Z' },
  { urlName: 'enterprise-asks', name: 'Enterprise asks', isPrivate: true, privateComments: false, posts: 80, created: '2021-02-01T15:30:00.000Z' },
]
export const categories = {
  'feature-requests': ['Bookings', 'Memberships', 'Front desk', 'Reports', ['Mobile app', ['iOS', 'Android']]],
  integrations: ['Payments', 'Accounting', 'Doors and access'], 'enterprise-asks': [],
}
/** Two boards each have a tag called mobile. Canny keeps tags per board. */
export const tags = { 'feature-requests': ['mobile', 'quick win', 'Größe L', 'accessibility'], integrations: ['mobile', 'api'], 'enterprise-asks': ['renewal risk'] }
/**
 * Ten posts were promised to a named customer for a date. Canny holds the month in eta. The day and the name stand
 * only in an internal comment and in the spreadsheet promises.csv, each in the time zone of whoever wrote it.
 */
export const promises = [
  { title: 'Waitlist that fills itself when someone cancels', customer: 'Ragna Þórsdóttir', gym: 'Basalt Hall', due: '2026-12-23T17:00:00-04:00', status: 'in progress', ships: 'tue' },
  { title: 'Family memberships on one bill', customer: 'Tomás Ibáñez', gym: 'Muro Norte', due: '2027-01-15T12:00:00+01:00', status: 'in progress' },
  { title: 'Export the day sheet as a PDF', customer: 'Yuki 田中', gym: 'Kabe Osaka', due: '2027-01-29T18:00:00+09:00', status: 'planned' },
  { title: 'Freeze a membership from the app', customer: 'Aoife Ní Bhriain', gym: 'Slab Dublin', due: '2027-01-31T17:00:00+00:00', status: 'planned', slips: 'thu' },
  { title: 'Door access through the turnstile', customer: 'Søren Kjær', gym: 'Klatreværket', due: '2027-02-12T16:00:00+01:00', status: 'planned', board: 'integrations' },
  { title: 'Payouts split per site', customer: 'Lindiwe Dube', gym: 'Granite Group', due: '2027-02-26T09:00:00+02:00', status: 'planned', board: 'enterprise-asks' },
  { title: 'Sort classes by instructor', customer: 'Zoë van Dijk', gym: 'Boven', due: '2027-03-05T17:00:00+01:00', status: 'planned' },
  { title: 'Belay test expiry reminders', customer: 'Omar El-Sayed', gym: 'Cairo Crux', due: '2027-03-19T17:00:00+02:00', status: 'planned' },
  { title: 'Single sign-on for staff', customer: 'Priyanka Iyer', gym: 'Granite Group', due: '2027-03-31T17:00:00+05:30', status: 'planned', board: 'enterprise-asks' },
  { title: 'Arabic receipts', customer: 'ليلى حداد', gym: 'Jidar Amman', due: '2027-04-30T17:00:00+03:00', status: 'planned' },
]
/** What these people did every week without writing it down. */
export const habits = [
  'A post moves to complete on the day the work is live, and the comment on that change is the email the voters read.',
  'A new promise goes into promises.csv and, as an internal comment, on the post.',
  'Dev adds a vote in the name of a gym that asked by email or phone.',
  'Nothing is closed without a reason that the customer can read.',
  'Monday starts with everything new since Friday. Friday ends with the list of what is due next month.',
]
export const topics = ['punch cards', 'kids classes', 'day passes', 'auto-renewal', 'staff rota', 'route setting log', 'gift vouchers', 'waivers', 'group bookings', 'shoe hire', 'late fees', 'member photos',
  'opening hours', 'instructor pay', 'heat map of busy hours', 'SMS reminders', 'refunds', 'price tiers', 'locker keys', 'QR check-in', 'birthday parties', 'competition signup', 'guest passes', 'tax codes', 'multi-site reports']
export const asks = ['Let members manage {t} themselves', 'Bulk edit {t}', 'Show {t} on the front desk screen', 'Report on {t} by month', 'Import {t} from a spreadsheet', 'Email staff when {t} change', 'Search {t} by member name', 'Undo a change to {t}',
  'Archive old {t}', 'Set a limit for {t}', 'Copy {t} between sites', 'Hide {t} from the public page', 'Colour labels for {t}', 'Add notes to {t}', 'Faster loading of {t}', 'Print {t}', 'Keyboard shortcuts for {t}', 'Approve {t} before they go live',
  'History of {t} for each member', 'Offline mode for {t}', 'Permissions for {t}', 'Remind members about {t}', 'Filter {t} by site', 'Default values for {t}']
export const foreign = ['Können wir {t} auch auf Deutsch anzeigen? Unsere Gäste verstehen die Begriffe nicht.', 'Nos moniteurs perdent du temps chaque soir avec {t}. Ce serait génial de l’automatiser.', '{t}を一覧で見たいです。毎朝手作業で確認しています。', 'نحتاج إلى إدارة {t} من الهاتف.', 'Potrzebujemy {t} także w aplikacji. Obsługa recepcji jest zbyt wolna.']
export const reasons = ['We do this by hand every evening and it takes about twenty minutes.', 'Our front desk asked for it again this week.', 'Two members left because of this.', 'The current page makes it easy to change the wrong person.', 'Head office wants the numbers by the third of the month.', 'It works on desktop but not on the tablet at reception.']
export const first = ['Ada', 'Bjørn', 'Chloé', 'Dmitri', 'Elif', 'Farah', 'Goran', 'Hana', 'Íñigo', 'Jun', 'Kwame', 'Léa', 'Małgorzata', 'Nils', 'Oğuz', 'Pilar', 'Quim', 'Renée', 'Søren', 'Tuuli', 'Ursula', 'Võ', 'Wen', 'Ximena', 'Yusuf', 'Zoë', '李', '佐藤', 'محمد']
export const last = ['Aldana', 'Bakker', 'Çelik', 'Dahl', 'Eriksson', 'Ferreira', 'García', 'Håkansson', 'Ivanov', 'Jensen', 'Kovač', 'Łukasik', 'Moreau', 'Núñez', 'O’Dea', 'Petrović', 'Quigley', 'Rossi', 'Sánchez', 'Tremblay', 'Ünal', 'Vogel', 'Wójcik', '娜', '健', 'Youssef', 'Zimmer']
export const gyms = ['Basalt Hall', 'Muro Norte', 'Kabe Osaka', 'Slab Dublin', 'Klatreværket', 'Granite Group', 'Boven', 'Cairo Crux', 'Jidar Amman', 'Crimpers Leeds', 'Halle Süd', 'Le Pan', 'Quartz & Chalk', 'Redpoint Lviv', 'Dyno Den', 'Sandstone Co-op', 'Peak Shed', 'Tufa Works', 'Overhang Oslo', 'Chalkline', 'Greenstone', 'Bloc Party', 'Vertikal Wien', 'Arête Lyon', 'Magnesia', 'The Crag Room', 'Rockfall Perth', 'Edge Lines', 'Friktion', 'Escalada Sul']
