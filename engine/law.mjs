// Where state law restricts building a new reactor. From the National Conference of State Legislatures' summary
// (updated April 16, 2026), and nothing found since says any of these changed. Every other state has no such law.
// This is typed in by hand: when a bill that lifts or adds a restriction is signed, change it here.
export const LAW_SOURCE = { name: 'NCSL, April 2026', url: 'https://www.ncsl.org/environment-and-natural-resources/states-restrictions-on-new-nuclear-power-facility-construction' };
export const LAW = {
  CA: 'No new fission plant until the federal government has approved a way to deal with its waste.',
  CT: 'Advanced reactors can go where the town agrees, and new reactors can go at Millstone. Anywhere else waits on a federal way to dispose of the waste.',
  HI: 'A fission plant needs a two-thirds vote of each chamber.',
  ME: 'A new plant needs a statewide vote, and a finding that federally approved waste disposal exists.',
  MA: 'A new plant needs a statewide vote and the legislature\u2019s approval, which turns on a federal waste repository.',
  MN: 'State regulators may not approve a new nuclear plant.',
  NY: 'No statewide ban. The Long Island Power Authority may not build or run a nuclear plant in its area.',
  OR: 'A new plant needs a licensed federal waste repository and a statewide vote.',
  RI: 'A new plant needs the General Assembly\u2019s approval.',
  VT: 'A new plant needs the General Assembly\u2019s approval.',
};
