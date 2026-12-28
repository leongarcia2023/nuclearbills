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
