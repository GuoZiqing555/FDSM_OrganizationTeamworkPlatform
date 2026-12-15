import {ArgumentsHost,Catch,HttpException} from '@nestjs/common';
import {BaseExceptionFilter} from '@nestjs/core';

const expected:Record<string,[number,string]>={
 '22P02':[400,'标识或输入格式无效，请重新选择'],
 '22007':[400,'日期格式无效'],
 '22008':[400,'日期或时间超出有效范围'],
 '23503':[409,'关联对象已变化，请刷新后重新选择'],
 '23505':[409,'记录已存在，请刷新后重试'],
 '23514':[400,'输入值超出允许范围'],
 '40001':[409,'其他人正在修改相关内容，请刷新后重试'],
 '40P01':[409,'相关内容正在同时更新，请刷新后重试'],
};

/** Convert known database input/concurrency errors, without leaking SQL/data. */
@Catch()
export class DatabaseErrors extends BaseExceptionFilter {
 catch(error:any,host:ArgumentsHost){
  const mapped=!(error instanceof HttpException)&&expected[error?.code];
  if(mapped){const [status,message]=mapped;host.switchToHttp().getResponse().status(status).json({statusCode:status,message});return;}
  super.catch(error,host);
 }
}
