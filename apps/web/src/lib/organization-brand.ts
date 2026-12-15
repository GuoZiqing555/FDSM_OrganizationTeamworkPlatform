'use client';

import {useOrganizationRuntime,type OrganizationBrand} from './organization-runtime';

const defaultBrand:OrganizationBrand={name:'我的党建',logo_url:'/brand/guan-logo.png',managed:false,activation_available:false,
 login_title:'欢迎回来',login_description:'登录组织运营工作台',login_image_url:'/brand/homepage-bg.jpg'};
export function useOrganizationBrand(){
 return useOrganizationRuntime().snapshot?.brand??defaultBrand;
}
