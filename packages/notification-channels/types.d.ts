export type ExtensionType=`ext_${string}`;
export type NoticeChannel=WechatChannel|'email'|'webhook'|ExtensionType;
export type ExtensionConfig={
 enabled:boolean;name:string;guide:string;secret:string;binding_key:string;profile_id:string;
 manifest:{id:string;version:number;endpoint:string;recipient_label:string;
  auth:{type:'none'|'header'|'bearer'|'body';field?:string};
  verification:Record<string,unknown>;notification:Record<string,unknown>;
  success?:{field:string;equals:boolean|string|number}};
};
export type WechatChannel='wechat_subscription'|'wechat_service';
export type WechatTemplate={id:string;fields:Record<string,string>;reusable?:boolean};
export type WechatConfig={
 shared_scope?:string;enabled:boolean;app_id:string;app_secret:string;token:string;encoding_aes_key:string;
 display_name:string;follow_qr_url:string;subscription_url:string;templates:Record<string,WechatTemplate>;
};
export type EmailConfig={enabled:boolean;host:string;port:number;secure:boolean;user:string;password:string;from:string;name:string};
export type WebhookConfig={enabled:boolean;url:string;secret:string;bearer:string;guide:string;name:string};
export type ChannelConfiguration={
 public_origin:string;active_since:string;prefix?:string;suffix?:string;
 channels:Record<WechatChannel,WechatConfig>&Record<ExtensionType,ExtensionConfig>&{email:EmailConfig;webhook:WebhookConfig};
 routes:{default:NoticeChannel[];by_kind:Record<string,NoticeChannel[]>};
};
