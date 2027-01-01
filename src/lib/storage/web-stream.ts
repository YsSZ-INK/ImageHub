import type { Readable } from "stream";

/**
 * Node Readable → Web ReadableStream 的安全桥接（Range 流式响应专用）。
 *
 * 直接使用 Readable.toWeb / transformToWebStream 时，客户端中途断开（关灯箱、关视频、
 * 取消下载）会先取消 web 流；但文件流/回源流往往还会再推来最后一两个 chunk，
 * 此时往已关闭的 controller 里 enqueue 会抛
 * 「Invalid state: Controller is already closed」(ERR_INVALID_STATE)，
 * 冒到进程层就变成 ⨯ uncaughtException。
 *
 * 这里对 enqueue / close / error 全部加保护，取消时主动销毁源流并停止读取。
 */
export function nodeReadableToWeb(node: Readable): ReadableStream<Uint8Array> {
  let finished = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      node.on("data", (chunk: Buffer) => {
        if (finished) return;
        try {
          controller.enqueue(chunk);
        } catch {
          // 消费端已取消：停止读取并释放文件句柄/连接
          finished = true;
          node.destroy();
          return;
        }
        // 背压：消费端跟不上就暂停读取，避免整文件堆进内存
        if ((controller.desiredSize ?? 0) <= 0) node.pause();
      });
      node.on("end", () => {
        if (finished) return;
        finished = true;
        try {
          controller.close();
        } catch {
          // 已被取消，忽略
        }
      });
      node.on("error", (err) => {
        if (finished) return;
        finished = true;
        try {
          controller.error(err);
        } catch {
          // 已被取消，忽略
        }
      });
    },
    pull() {
      if (!finished) node.resume();
    },
    cancel() {
      finished = true;
      node.destroy();
    },
  });
}
