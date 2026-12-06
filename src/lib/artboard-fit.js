// 欢迎页按设计画板绘制，再整体等比缩放到可用区域。
// 比例必须是「可用尺寸 ÷ 画板尺寸」得到的无单位数字，含留白（contain），不裁切也不拉伸。
export function fitScale(availableWidth, availableHeight, artboardWidth, artboardHeight) {
  const width = Number(availableWidth);
  const height = Number(availableHeight);
  const artWidth = Number(artboardWidth);
  const artHeight = Number(artboardHeight);
  if (!(width > 0) || !(height > 0) || !(artWidth > 0) || !(artHeight > 0)) return 1;
  return Math.min(width / artWidth, height / artHeight);
}
