// The 50 states and DC, and what each one's Open States scraper needs.
export const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
export const CODES = Object.keys(STATES);

// Virginia's main scraper wants an API key that takes days to get. Its other one reads the state's nightly CSV files.
export const SCRAPER = { VA: 'csv_bills' };

// Scrapers that can't start without a key from the legislature. Until the key is a repository secret, the state
// comes from LegiScan if there is a LegiScan key, and shows as "waiting" if there isn't.
export const NEEDS = {
  NY: ['NEW_YORK_API_KEY'], IN: ['INDIANA_API_KEY'], DC: ['DC_API_KEY'], AR: ['AR_FTP_USER', 'AR_FTP_PASSWORD'],
};

// Sites that turn away GitHub's machines (HTTP 403). With a LegiScan key, these states come from LegiScan.
export const REFUSES = ['IL'];

// The sessions Open States' volunteers hadn't added yet when this was written (December 2026), named the way each
// scraper expects. The dates are MultiState's (multistate.us/resources/2027-legislative-session-dates), with the
// second year's end estimated. An entry stops mattering the day Open States adds the same session.
export const AHEAD = {
  AL: ['2027rs', '2027 Regular Session', '2027-02-02', '2027-05-13', { _scraped_name: 'Regular Session 2027' }],
  AK: ['35', '35th Legislature (2027-2028)', '2027-01-19', '2028-05-17'],
  CO: ['2027A', '2027 Regular Session', '2027-01-11', '2027-05-10'],
  CT: ['2027', '2027 Regular Session', '2027-01-06', '2027-06-09', { _scraped_name: '2027' }],
  GA: ['2027_28', '2027-2028 Regular Session', '2027-01-11', '2028-04-04'],
  KS: ['2027-2028', '2027-2028 Regular Session', '2027-01-11', '2028-04-30', { _scraped_name: 'b2027_28' }],
  KY: ['2027RS', '2027 Regular Session', '2027-01-05', '2027-03-30'],
  LA: ['2027', '2027 Regular Session', '2027-04-12', '2027-06-10', { extras: { session_id: '27RS' } }],
  MA: ['195th', '195th Legislature (2027-2028)', '2027-01-06', '2028-07-31', { _scraped_name: '195th' }],
  MI: ['2027-2028', '2027-2028 Regular Session', '2027-01-13', '2028-12-31', { _scraped_name: '2027-2028' }],
  NE: ['110', '110th Legislature (2027-2028)', '2027-01-06', '2028-04-20', { _scraped_name: '110th Legislature 1st and 2nd Sessions' }],
  NM: ['2027', '2027 Regular Session', '2027-01-19', '2027-03-20', { _scraped_name: '2027 Regular' }],
  NC: ['2027', '2027-2028 Session', '2027-01-13', '2028-07-31'],
  OH: ['137', '137th Legislature (2027-2028)', '2027-01-04', '2028-12-31', { _scraped_name: '137th (2027-2028)' }],
  OR: ['2027R1', '2027 Regular Session', '2027-01-11', '2027-06-19'],
  PA: ['2027-2028', '2027-2028 Regular Session', '2027-01-05', '2028-11-30', { extras: { session_year: '2027' } }],
  RI: ['2027', '2027 Regular Session', '2027-01-05', '2027-06-30', { _scraped_name: '2027' }],
  WV: ['2027', '2027 Regular Session', '2027-01-13', '2027-03-13', { _scraped_name: '2027' }],
  WI: ['2027', '2027-2028 Regular Session', '2027-01-04', '2028-03-31', { _scraped_name: '2027 Regular Session' }],
};
export const aheadSession = ST => {
  const a = AHEAD[ST];
  return a && { _scraped_name: a[1], classification: 'primary', identifier: a[0], name: a[1], start_date: a[2], end_date: a[3], active: true, ...a[4] };
};
