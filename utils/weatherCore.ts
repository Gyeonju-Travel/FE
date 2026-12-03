// 경주시청 기준 기상청 격자 좌표 (전국 5km 격자, LCC 투영법으로 변환한 값). 경주 날씨만 다루므로 고정값 사용.
export const GYEONGJU_NX = 101;
export const GYEONGJU_NY = 92;

export type SkyCondition = 'sunny' | 'cloudy' | 'overcast' | 'rain' | 'snow' | 'sleet';

export interface GyeongjuWeather {
  temperatureC: number;
  sky: SkyCondition;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 초단기예보(getUltraSrtFcst) 발표시각은 매시 30분 생성, :45 이후부터 조회 가능.
 * 기상청 API는 KST(UTC+9) 기준이므로 해외 기기(App Store 심사 등)에서도 KST로 계산한다. */
export function getBaseDateTime(now: Date): { baseDate: string; baseTime: string } {
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  if (kst.getUTCMinutes() < 45) {
    kst.setUTCHours(kst.getUTCHours() - 1);
  }
  const baseDate = `${kst.getUTCFullYear()}${pad2(kst.getUTCMonth() + 1)}${pad2(kst.getUTCDate())}`;
  const baseTime = `${pad2(kst.getUTCHours())}30`;
  return { baseDate, baseTime };
}

export function skyFromCodes(sky: string, pty: string): SkyCondition {
  switch (pty) {
    case '1':
    case '4':
    case '5':
      return 'rain';
    case '2':
    case '6':
      return 'sleet';
    case '3':
    case '7':
      return 'snow';
  }
  switch (sky) {
    case '3':
      return 'cloudy';
    case '4':
      return 'overcast';
    default:
      return 'sunny';
  }
}

/** 기상청 응답의 item 배열에서 가장 가까운 예보 시각의 기온·하늘상태를 뽑아낸다. */
export function parseWeatherItems(items: any[]): GyeongjuWeather | null {
  if (items.length === 0) return null;

  // 가장 이른 예보 시각(fcstDate+fcstTime) 하나만 사용 = 사실상 '지금' 날씨.
  const earliest = items.reduce((min, cur) =>
    `${cur.fcstDate}${cur.fcstTime}` < `${min.fcstDate}${min.fcstTime}` ? cur : min
  );
  const nearestKey = `${earliest.fcstDate}${earliest.fcstTime}`;
  const nearestItems = items.filter((it: any) => `${it.fcstDate}${it.fcstTime}` === nearestKey);

  const byCategory = Object.fromEntries(nearestItems.map((it: any) => [it.category, it.fcstValue]));
  if (byCategory.T1H === undefined || byCategory.T1H === null || byCategory.T1H === '') return null;
  const temp = Number(byCategory.T1H);
  if (!Number.isFinite(temp)) return null;

  return {
    temperatureC: Math.round(temp),
    sky: skyFromCodes(byCategory.SKY ?? '1', byCategory.PTY ?? '0'),
  };
}
