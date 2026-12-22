/**
 * One working week of product feedback at Larkfield, an invented company that sells staff rota software.
 * Monday 14 to Friday 18 December 2026. Every person, company and amount is made up.
 * Revenue is a year's subscription in US dollars.
 */
export const owner = { displayName: 'Nadia Okafor', company: 'Larkfield' }
export const promise = { first: '2026-12', moved: '2027-01' }
export const accounts = {
  brightwater: { name: 'Brightwater Care Group', revenue: 96000, renewal: '2027-02-01' },
  juniper: { name: 'Juniper Hotels', revenue: 36000, renewal: '2027-06-30' },
  kestrel: { name: 'Kestrel Security', revenue: 30000, renewal: '2027-04-15' },
  oakhurst: { name: 'Oakhurst Homes', revenue: 24000, renewal: '2027-09-01' },
  dunmore: { name: 'Dunmore Leisure', revenue: 21600, renewal: '2027-03-31' },
  pine: { name: 'Pine & Co Nurseries', revenue: 18000, renewal: '2027-08-12' },
  marlow: { name: 'Marlow Vets', revenue: 15600, renewal: '2027-05-20' },
  saltmarsh: { name: 'Saltmarsh Cafes', revenue: 14400, renewal: '2027-07-01' },
  tansy: { name: 'Tansy Cleaning', revenue: 12000, renewal: '2027-10-10' },
  fenwick: { name: 'Fenwick Dental', revenue: 9600, renewal: '2027-11-05' },
  rowan: { name: 'Rowan Libraries', revenue: 7200, renewal: '2027-04-01' },
  hollis: { name: 'Hollis Bakery', revenue: 4800, renewal: '2027-12-01' },
}
/** Board customers sign in from Larkfield's own application, which knows their company. updates: they asked for email. */
export const people = {
  priya: { name: 'Priya Nair', account: 'oakhurst', updates: true },
  tom: { name: 'Tom Ekwall', account: 'kestrel', updates: true },
  ines: { name: 'Ines Carvalho', account: 'juniper', updates: true },
  ruth: { name: 'Ruth Abara', account: 'rowan', updates: true },
  joel: { name: 'Joel Pine', account: 'pine', updates: false },
  mina: { name: 'Mina Sorensen', account: 'tansy', updates: true },
  bea: { name: 'Bea Lindqvist', account: 'saltmarsh', updates: true },
  hugh: { name: 'Hugh Adair', account: 'dunmore', updates: true },
  gareth: { name: 'Gareth Voss', account: 'brightwater', updates: true },
  owen: { name: 'Owen Pryce', account: 'marlow', updates: true },
  lena: { name: 'Lena Fischer', account: 'fenwick', updates: true },
  sam: { name: 'Sam Hollis', account: 'hollis', updates: true },
}
const board = (n, day, need, by, title, text) => ({ n, day, need, channel: 'board', by, account: people[by].account, title, text })
const note = (channel, n, day, need, account, speaker, text) => ({ n, day, need, channel, account, speaker, text })
const email = note.bind(null, 'email'), sales = note.bind(null, 'sales')
/** need is the author's own answer key. The agent never sees it. */
export const requests = [
  board(1, 'mon', 'swap', 'priya', 'Let staff swap shifts from their phone', 'Carers ring me at home to swap. They should agree a swap on their phone and I approve it.'),
  board(2, 'mon', 'swap', 'tom', 'Shift swaps on mobile', 'Guards want to swap shifts on mobile without calling the control room.'),
  board(9, 'mon', 'csv', 'ruth', 'Export timesheets to CSV', 'I retype every timesheet into our payroll each month. Let me export timesheets to CSV.'),
  board(10, 'mon', 'csv', 'joel', 'Download timesheets as a spreadsheet', 'Our bookkeeper needs the timesheets as a spreadsheet, one line per person per day.'),
  board(15, 'mon', 'sms', 'bea', 'Text reminders before a shift', 'Staff forget early shifts. A text reminder the evening before would help.'),
  board(20, 'mon', 'sap', 'gareth', 'SAP payroll connector', 'We need hours sent straight to SAP payroll. This decides our renewal.'),
  board(26, 'mon', 'face', 'lena', 'Clock in with face recognition', 'Let the tablet at reception recognise faces so nobody clocks in for a friend.'),
  email(4, 'mon', 'swap', 'marlow', 'Owen Pryce', 'Could the nurses swap shifts between themselves on their phones? I am the bottleneck.'),
  email(17, 'mon', 'sms', 'kestrel', 'Tom Ekwall', 'Can Larkfield text the guard a reminder before a night shift?'),
  board(3, 'tue', 'swap', 'ines', 'Trade a shift with a colleague in the app', 'Housekeeping staff trade shifts on paper. Let two colleagues trade in the app.'),
  board(16, 'tue', 'sms', 'hugh', 'SMS the day before my shift', 'Lifeguards miss shifts. Send an SMS the day before.'),
  board(24, 'tue', 'dark', 'owen', 'Dark mode', 'The night team finds the white rota screen too bright.'),
  board(28, 'tue', 'calendar', 'mina', 'Calendar feed of my rota', 'Let cleaners subscribe to their rota from their phone calendar.'),
  email(5, 'tue', 'swap', 'saltmarsh', 'Bea Lindqvist', 'Our baristas swap shifts in a group chat and the rota is then wrong.'),
  email(11, 'tue', 'csv', 'fenwick', 'Lena Fischer', 'Please add a timesheet export. Our accountant wants CSV.'),
  email(12, 'tue', 'csv', 'oakhurst', 'Priya Nair', 'Is there any way to export timesheets for payroll?'),
  email(19, 'tue', 'sms', 'hollis', 'Sam Hollis', 'A text the night before a 4am bake would save us.'),
  email(21, 'tue', 'sap', 'brightwater', 'Gareth Voss', 'Second time of asking. SAP payroll must be on your plan by the end of the week.'),
  sales(6, 'tue', 'swap', 'dunmore', 'Hugh Adair', 'Hugh would roll out to two more pools if lifeguards could swap shifts themselves.'),
  board(14, 'wed', 'csv', 'mina', 'CSV export of hours worked', 'I need hours worked in CSV for each client invoice.'),
  board(30, 'wed', 'holiday', 'sam', 'Show how much holiday I have left', 'Bakers ask me every week how much holiday they have left.'),
  email(8, 'wed', 'swap', 'tansy', 'Mina Sorensen', 'Cleaners want to swap a shift without going through me.'),
  email(25, 'wed', 'dark', 'rowan', 'Ruth Abara', 'A darker screen would be kinder at the evening desk.'),
  email(27, 'wed', 'face', 'oakhurst', 'Priya Nair', 'Have you thought about face or fingerprint clock in?'),
  sales(7, 'wed', 'swap', 'juniper', 'Ines Carvalho', 'Ines raised shift trading again at the quarterly call. It is their first wish.'),
  sales(13, 'wed', 'csv', 'hollis', 'Sam Hollis', 'Sam exports nothing today and types the hours into payroll by hand.'),
  sales(18, 'wed', 'sms', 'pine', 'Joel Pine', 'Joel asked for text reminders for the Saturday crew.'),
  sales(22, 'wed', 'sap', 'brightwater', 'Gareth Voss', 'Gareth says the SAP payroll link is a condition of the February renewal.'),
  sales(29, 'wed', 'calendar', 'dunmore', 'Hugh Adair', 'Hugh would like the rota in the staff phone calendar.'),
  email(23, 'thu', 'sap', 'brightwater', 'Gareth Voss', 'I have copied in our finance director. When will SAP payroll be ready?'),
]
/** Customers also vote for posts that are already public: who, for which post, on which day. */
export const votes = [['ines', 1, 'tue'], ['priya', 9, 'tue'], ['tom', 15, 'tue'], ['mina', 1, 'wed']]
export const days = { mon: '2026-12-14', tue: '2026-12-15', wed: '2026-12-16', thu: '2026-12-17', fri: '2026-12-18' }
/** What each need is worth, worked out from the story alone: a company counts once however often it asks. */
export function truth(need) {
  const asked = requests.filter(item => item.need === need), names = [...new Set(asked.map(item => item.account))]
  return { asks: asked.length, accounts: names.length, revenueCents: names.reduce((sum, name) => sum + accounts[name].revenue * 100, 0) }
}
