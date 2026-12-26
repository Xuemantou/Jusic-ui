/** 只替代网络传输。订阅、握手、发送和解析仍使用项目的 STOMP 客户端。 */
export default class MockSockJS {
  static opened: MockSockJS[] = []
  readyState = 0
  sent: string[] = []
  onopen?: () => void
  onclose?: (event: { type: string }) => void
  onmessage?: (event: { data: string }) => void

  constructor(public url: string) {
    MockSockJS.opened.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  handshake() {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: 'CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0' })
  }

  frame(type: string, data: unknown) {
    const json = JSON.stringify({ code: '20000', message: 'ok', data })
    this.onmessage?.({ data: `${type}\ncontent-length:${Buffer.byteLength(json)}\n\n${json}\0` })
  }

  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ type: 'close' })
  }
}
