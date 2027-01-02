import { describe, expect, it } from 'vitest';
import { createPlanStream, readClosedImages } from './streamPlan';

const img = (n: number) => `{"position":"P${n}","tag":"scene ${n}, {{x}}","characters":[{"name":"a","tag":"girl"}]}`;

describe('readClosedImages', () => {
  it('chỉ lấy ảnh đã đóng ngoặc, bỏ ảnh đang viết dở', () => {
    const got = readClosedImages(`{"changes":[],"images":[${img(1)},{"position":"P2","tag":"half`);
    expect(got?.images).toEqual([JSON.parse(img(1))]);
    expect(got?.changes).toEqual([]);
  });

  it('dấu ngoặc và dấu nháy thoát trong chuỗi không làm đóng sớm', () => {
    const tricky = '{"position":"P1","tag":"a } ] \\" } b"}';
    expect(readClosedImages(`{"changes":[],"images":[${tricky.slice(0, -2)}`)?.images).toEqual([]);
    expect(readClosedImages(`{"changes":[],"images":[${tricky}`)?.images).toEqual([JSON.parse(tricky)]);
  });

  it('đang suy nghĩ thì chờ; JSON nháp trong thinking không bị lấy', () => {
    const draft = `<thinking>{"changes":[],"images":[${img(9)}]}`;
    expect(readClosedImages(draft)).toBeNull();
    const text = `${draft}</thinking>\n{"changes":[],"images":[${img(1)}`;
    expect(readClosedImages(text)?.images).toEqual([JSON.parse(img(1))]);
  });

  it('thiếu thẻ mở thinking vẫn lấy phần sau thẻ đóng', () => {
    const text = `{"changes":[],"images":[${img(9)}]}</think>{"changes":[],"images":[${img(1)}`;
    expect(readClosedImages(text)?.images).toEqual([JSON.parse(img(1))]);
  });

  it('images đứng trước changes: chờ tới khi changes đóng', () => {
    const text = `{"images":[${img(1)}],"changes":[{"name":"a"}`;
    expect(readClosedImages(text)).toBeNull();
    expect(readClosedImages(`${text}]}`)?.images).toHaveLength(1);
  });

  it('chưa có JSON hoặc changes viết dở → null', () => {
    expect(readClosedImages('')).toBeNull();
    expect(readClosedImages('xin chào')).toBeNull();
    expect(readClosedImages('{"changes":[{"name":"a"}')).toBeNull();
  });

  it('nhận JSON trong khối mã có xuống dòng', () => {
    expect(readClosedImages('```json\n{\n "changes": [],\n "images": [\n {"position":"P1","tag":"a"},\n')?.images).toHaveLength(1);
  });
});

describe('createPlanStream', () => {
  it('đút từng ký tự: mỗi ảnh báo đúng một lần, đúng thứ tự, ngay khi đóng', () => {
    const seen: string[] = [];
    const feed = createPlanStream(raw => (JSON.parse(raw).images as { tag: string }[]).map(i => i.tag), tag => seen.push(tag));
    const full = `{"changes":[],"images":[${img(1)},${img(2)}]}`;
    for (let i = 1; i <= full.length; i++) {
      feed(full.slice(0, i));
      if (i === full.indexOf(img(2))) expect(seen).toEqual(['scene 1, {{x}}']);
    }
    expect(seen).toEqual(['scene 1, {{x}}', 'scene 2, {{x}}']);
  });

  it('build ném lỗi (ảnh không hợp lệ) → không báo ảnh, không làm hỏng luồng đọc', () => {
    const seen: unknown[] = [];
    const feed = createPlanStream(() => { throw new Error('bad'); }, item => seen.push(item));
    expect(() => feed(`{"changes":[],"images":[${img(1)}`)).not.toThrow();
    expect(seen).toEqual([]);
  });
});
