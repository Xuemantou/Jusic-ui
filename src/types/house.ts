/** 房间信息 */
export interface House {
  id: string
  name: string
  desc: string
  /** 在线人数 */
  population?: number
  /** 是否需要密码 */
  needPwd: boolean
  password?: string
  /** 房间永存 */
  enableStatus?: boolean
  /** 赞赏订单号 */
  retainKey?: string
  /** 房间公告 */
  announce?: {
    content?: string
  }
}

/** 创建房间表单 */
export interface HouseForm {
  name: string
  desc: string
  password: string
  needPwd: boolean
  enableStatus: boolean
  retainKey: string
  /** 房间管理员密码：创建时设置，用于进入本房间的管理面板（/auth/admin 提权） */
  adminPwd: string
}

/** 聊天消息（后端 Chat 默认 type='chat'，系统提示为本地构造的 'notice'） */
export interface ChatMessage {
  /** 前端分配的自增 id，仅用于列表 key */
  id?: number
  type?: 'chat' | 'notice'
  content?: string
  nickName?: string
  sessionId?: string
  sendTime?: number
}

/** 默认歌单的一个同步源 */
export interface DefaultPlaylistSource {
  /** 形如 wy:歌单id / qq:歌单id */
  source: string
  /** 上次成功同步到的曲目数 */
  count: number
}

/** 默认歌单同步信息（管理面板展示；由 DEFAULT_PLAYLIST_INFO 消息更新） */
export interface DefaultPlaylistInfo {
  /** 当前默认歌单曲目数 */
  size: number
  sources: DefaultPlaylistSource[]
  /** 手动添加的单曲数（不参与同步） */
  manualCount: number
  /** 本轮还剩多少首没播（null 表示还没开始新的一轮） */
  cycleRemaining: number | null
  /** 上次同步时间（毫秒时间戳） */
  lastSync: number | null
  /** 上次同步的错误信息，空串表示成功 */
  lastError: string
}
