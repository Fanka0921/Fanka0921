import { writeFile } from 'node:fs/promises';

const query = `query ProfileCalendar($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`;

const colors = ['--quiet', '--low', '--middle', '--high', '--peak'];
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const number = new Intl.NumberFormat('en-US');

/**
 * Fetch the contribution calendar visible to the workflow token.
 * @param {string} login GitHub account to display.
 * @param {string} token GitHub Actions authentication token.
 * @param {Date} now UTC end of the contribution window.
 */
export async function fetchCalendar(login, token, now) {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 364);
  start.setUTCHours(0, 0, 0, 0);
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { login, from: start.toISOString(), to: now.toISOString() } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
  const data = await response.json();
  if (data.errors?.length) throw new Error(data.errors.map(({ message }) => message).join('; '));
  const calendar = data.data?.user?.contributionsCollection?.contributionCalendar;
  if (!Number.isSafeInteger(calendar?.totalContributions) || !calendar.weeks?.length) {
    throw new Error('GitHub API did not return a contribution calendar');
  }
  return calendar;
}

/**
 * Draw the contribution calendar as a standalone profile SVG.
 * @param {{totalContributions: number, weeks: Array}} calendar Calendar returned by GitHub.
 * @returns {string} SVG markup.
 */
export function renderCalendar({ totalContributions, weeks }) {
  const days = weeks.flatMap(({ contributionDays }, column) =>
    contributionDays.map(({ date, contributionCount, contributionLevel }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(contributionCount)) {
        throw new Error('Invalid contribution data');
      }
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      const level = levels.indexOf(contributionLevel);
      if (!Number.isInteger(weekday) || level < 0) throw new Error('Invalid contribution date or level');
      return {
        date,
        active: contributionCount > 0,
        cell: `<rect x="${27 + column * 17}" y="${114 + weekday * 17}" width="13" height="13" rx="2" fill="var(${colors[level]})"><title>${date}: ${contributionCount}</title></rect>`,
      };
    })
  );
  if (!days.length) throw new Error('GitHub returned an empty contribution calendar');
  const dateRange = `${days[0].date} / ${days.at(-1).date}`;
  const activeDays = days.filter(({ active }) => active).length;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="282" viewBox="0 0 960 282" role="img" aria-labelledby="title desc">
  <title id="title">GitHub contributions</title>
  <desc id="desc">${totalContributions} contributions across ${activeDays} active days, ${dateRange}.</desc>
  <style>
    svg { --paper:#f4f0e9; --ink:#303b50; --muted:#585f71; --line:#d9cdbf; --accent:#98664a; --quiet:#e7dfd7; --low:#caa58d; --middle:#a97b65; --high:#865c61; --peak:#5e465d; }
    @media(prefers-color-scheme:dark) { svg { --paper:#161e2e; --ink:#efe3d1; --muted:#b7bac9; --line:#434555; --accent:#e6b38d; --quiet:#29334a; --low:#866372; --middle:#ae7e85; --high:#d49a8d; --peak:#ffe1b1; } }
  </style>
  <rect x=".5" y=".5" width="959" height="281" rx="3" fill="var(--paper)" stroke="var(--line)"/>
  <path d="M27 95h906m-906 141h906" stroke="var(--line)"/>
  <g font-family="Georgia,'Songti SC',SimSun,serif">
    <text x="27" y="36" fill="var(--accent)" font-size="16" letter-spacing="3">THE PAST YEAR</text>
    <text x="27" y="73" fill="var(--ink)" font-size="30">${number.format(totalContributions)} contributions</text>
    <text x="933" y="73" text-anchor="end" fill="var(--muted)" font-size="22">${number.format(activeDays)} active days</text>
    <text x="27" y="263" fill="var(--muted)" font-size="18">${dateRange}</text>
    <text x="765" y="263" fill="var(--muted)" font-size="17">Less</text>
    ${colors.map((color, index) => `<rect x="${818 + index * 15}" y="251" width="12" height="12" rx="2" fill="var(${color})"/>`).join('')}
    <text x="933" y="263" text-anchor="end" fill="var(--muted)" font-size="17">More</text>
  </g>
  ${days.map(({ cell }) => cell).join('\n  ')}
</svg>
`;
}

if (import.meta.main) {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY_OWNER } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY_OWNER) {
    throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY_OWNER must be set');
  }
  const calendar = await fetchCalendar(GITHUB_REPOSITORY_OWNER, GITHUB_TOKEN, new Date());
  await writeFile(new URL('../assets/contributions.svg', import.meta.url), renderCalendar(calendar));
}
