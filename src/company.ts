// 法人番号から、補助金の条件と比較する法人の属性 (所在地・従業員数) を引く。
// プロファイル API (profile.queria.io) を service binding (PROFILE、entrypoint は Internal) で呼ぶ。
// 法人の属性はプロファイル API が company_profile から返すものをそのまま使い、ここでは計算しない

import type { Source } from "./attribution";

/** 補助金の条件と比較する法人の属性。分からない項目は null */
export type Applicant = {
  prefecture_code: string | null;
  city_name: string | null;
  industry_code: string | null;
  employees: number | null;
};

/** 法人番号で引いた法人。属性のうち、プロファイル API から取ったもの */
export type Company = {
  legal_entity_number: string;
  name: string;
  prefecture_code: string | null;
  city_name: string | null;
  employees: number | null;
  /** 業種の名前。出典ごとに分類が違い、産業分類のコードではないので、比較には使わず参考に返す */
  industry: string | null;
  source: Source;
};

type Value = { value: unknown };
type ProfileCompany = {
  company: {
    legal_entity_number: string;
    name: string;
    prefecture_code: string | null;
    city_name: string | null;
  };
  indicators: { employee_number?: Value; industry?: Value };
  source: Source;
};

export const isLegalEntityNumber = (s: string) => /^\d{13}$/.test(s);

const numberOrNull = (v: unknown) => (typeof v === "number" ? v : null);
const stringOrNull = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

/** 法人が無ければ null。プロファイル API が 404 以外のエラーを返したら例外にする */
export const findCompany = async (
  profile: Fetcher,
  legalEntityNumber: string,
): Promise<Company | null> => {
  const response = await profile.fetch(
    `https://profile.queria.io/v1/companies/${legalEntityNumber}`,
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`profile: ${response.status}`);
  const body = (await response.json()) as ProfileCompany;
  return {
    legal_entity_number: body.company.legal_entity_number,
    name: body.company.name,
    prefecture_code: body.company.prefecture_code,
    city_name: body.company.city_name,
    employees: numberOrNull(body.indicators.employee_number?.value),
    industry: stringOrNull(body.indicators.industry?.value),
    source: body.source,
  };
};
