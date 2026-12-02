// 応答の出典 (source)。ジオコーダー・法人名寄せ・プロファイルと同じ { dataset, version, attribution } の形。
// Jグランツの Web-API 利用規約は出典の表示と、加工したときはその旨の記載を求めるので、結果を公開するときは attribution を一緒に表示してもらう

export type Source = { dataset: string; version: string; attribution: string[] };

export const JGRANTS_ATTRIBUTION =
  "出典：Jグランツ（デジタル庁）の公開 API のデータを Queria が加工して作成";

export const sourceOf = (version: string): Source => ({
  dataset: "queria/jgrants",
  version,
  attribution: [JGRANTS_ATTRIBUTION],
});
