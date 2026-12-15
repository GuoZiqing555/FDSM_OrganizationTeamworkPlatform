'use strict';
const {taskStates}=require('./catalog.json');
const {taskColors}=require('./theme.cjs');

function palette({primary,hover,accent,background,surface,text,muted,border,sidebar,button=primary,buttonText='#ffffff',tasks}) {
  const colors={
    primary,primaryHover:hover,accentSurface:accent,background,surface,text,muted,border,sidebar,
    navigationActive:accent,navigationText:primary,button,buttonText,quietButton:surface,quietButtonText:primary,
    ...taskColors(tasks),
  };
  return colors;
}

const groups=[
  ['浅色风格',[
    ['系统默认',{}],
    ['海湾蓝',palette({tasks:['#f33f57','#db7100','#0085eb','#7990ac'],
     primary:'#245982',hover:'#1b486a',accent:'#e3eef8',background:'#f0f5f9',surface:'#fcfdff',text:'#193044',muted:'#506778',border:'#d4e0e9',sidebar:'#f6fafd'})],
    ['松石绿',palette({tasks:['#ed4059','#db7200','#009878','#75948b'],
     primary:'#236650',hover:'#174f3c',accent:'#e0efe7',background:'#f1f6f3',surface:'#fbfefc',text:'#20362e',muted:'#4f695e',border:'#d3e1d9',sidebar:'#f6faf7'})],
    ['暖琥珀',palette({tasks:['#ef432b','#dd7000','#1479dc','#948394'],
     primary:'#865019',hover:'#6b3d14',accent:'#f6ead8',background:'#f7f3ed',surface:'#fffdf8',text:'#352a20',muted:'#6c5d4d',border:'#e7dccf',sidebar:'#fbf7ef'})],
  ]],
  ['深色风格',[
    ['石墨灰',palette({tasks:['#ff647c','#ffb838','#5dbaff','#9daac4'],
     primary:'#c6d2df',hover:'#dce6f0',accent:'#303843',background:'#191b1e',surface:'#22252a',text:'#f0f1f3',muted:'#b2bac4',border:'#424951',sidebar:'#1e2125',button:'#c6d2df',buttonText:'#18202a'})],
    ['夜海蓝',palette({tasks:['#ff697d','#ffbb3c','#44bdff','#90a7c5'],
     primary:'#9ac8f5',hover:'#bcdeff',accent:'#263c53',background:'#161b22',surface:'#1e2630',text:'#edf2f8',muted:'#adbccb',border:'#3f5062',sidebar:'#1a212a',button:'#9ac8f5',buttonText:'#11253b'})],
    ['深林绿',palette({tasks:['#ff7766','#ffc344','#3de39d','#8db5a9'],
     primary:'#9bd4b9',hover:'#b9e8d3',accent:'#284038',background:'#171f1c',surface:'#202c27',text:'#edf4ef',muted:'#afc1b8',border:'#40564d',sidebar:'#1b2521',button:'#9bd4b9',buttonText:'#152e24'})],
    ['暖铜色',palette({tasks:['#ff765c','#ffb735','#32d7c6','#baa193'],
     primary:'#efbc92',hover:'#ffdbbd',accent:'#47362c',background:'#201a17',surface:'#2b231f',text:'#f7efea',muted:'#c7b9af',border:'#53463d',sidebar:'#251d19',button:'#efbc92',buttonText:'#362115'})],
  ]],
  ['商务风格',[
    ['远洋蓝',palette({tasks:['#eb3254','#db7300','#116ef2','#738baa'],
     primary:'#154c85',hover:'#103863',accent:'#d9e9fa',background:'#eff3f8',surface:'#ffffff',text:'#172b43',muted:'#465d74',border:'#c2d0df',sidebar:'#132842'})],
    ['金融绿',palette({tasks:['#e83c4e','#d97500','#00966f','#738f87'],
     primary:'#11604e',hover:'#094435',accent:'#dbefe7',background:'#f1f5f3',surface:'#ffffff',text:'#173b32',muted:'#49665b',border:'#bbcec6',sidebar:'#10382f'})],
    ['铂金灰',palette({tasks:['#e73860','#da7400','#3f70e8','#818ba3'],
     primary:'#4e5669',hover:'#363d4d',accent:'#e6eaf1',background:'#f0f2f6',surface:'#ffffff',text:'#1e2330',muted:'#535e70',border:'#caced8',sidebar:'#282e3b'})],
    ['勃艮第',palette({tasks:['#e52167','#e16c00','#0386ac','#9e7e95'],
     primary:'#812d49',hover:'#601d34',accent:'#f7e4eb',background:'#f6f1f1',surface:'#ffffff',text:'#321e27',muted:'#705560',border:'#dfc6ce',sidebar:'#411c2b'})],
  ]],
  ['鲜艳风格',[
    ['电光紫',palette({tasks:['#fc2364','#ef6000','#843afe','#9280bc'],
     primary:'#6724d9',hover:'#5012b6',accent:'#e9ddff',background:'#f4eeff',surface:'#fefdff',text:'#291351',muted:'#614e81',border:'#cbb2f3',sidebar:'#441598'})],
    ['柑橘橙',palette({tasks:['#f52d3d','#ed6200','#1664ff','#91839f'],
     primary:'#aa3600',hover:'#862201',accent:'#ffe0ca',background:'#fff1df',surface:'#fffdfa',text:'#391a07',muted:'#71401d',border:'#efba8d',sidebar:'#ffce53',button:'#fd6410',buttonText:'#271000'})],
    ['莓果红',palette({tasks:['#eb1469','#e66b00','#6052fa','#9c7da7'],
     primary:'#bb0053',hover:'#92003f',accent:'#ffd9e6',background:'#fff0f7',surface:'#ffffff',text:'#42132c',muted:'#79445d',border:'#f5aeca',sidebar:'#970840'})],
    ['极光青',palette({tasks:['#ff5e86','#ffca27','#23f6d6','#78abc5'],
     primary:'#51fadb',hover:'#9bffec',accent:'#004b50',background:'#041b2c',surface:'#09293c',text:'#ecffff',muted:'#a7d4ed',border:'#286481',sidebar:'#061429',button:'#28f2d3',buttonText:'#052b32'})],
  ]],
  ['高对比度',[
    ['黑白',palette({tasks:['#e00029','#d66900','#0051ef','#697083'],
     primary:'#101010',hover:'#000000',accent:'#e4e4e4',background:'#ffffff',surface:'#ffffff',text:'#000000',muted:'#272727',border:'#383838',sidebar:'#000000',button:'#000000',buttonText:'#ffffff'})],
    ['黑底金黄',palette({tasks:['#ff5d71','#ffe329','#32d4ff','#b7bed5'],
     primary:'#ffea36',hover:'#fff8a1',accent:'#403600',background:'#000000',surface:'#080808',text:'#ffffff',muted:'#f1f1f1',border:'#ffe654',sidebar:'#000000',button:'#ffea36',buttonText:'#000000'})],
    ['白底钴蓝',palette({tasks:['#e60034','#d66500','#003fea','#627395'],
     primary:'#002a8d',hover:'#001749',accent:'#dae4ff',background:'#ffffff',surface:'#ffffff',text:'#000923',muted:'#142655',border:'#234282',sidebar:'#001349'})],
    ['午夜冰蓝',palette({tasks:['#ff628f','#ffd239','#33edff','#97b3d6'],
     primary:'#67efff',hover:'#b9f7ff',accent:'#063953',background:'#000614',surface:'#001128',text:'#ffffff',muted:'#c2ecff',border:'#75e8ff',sidebar:'#000614',button:'#67efff',buttonText:'#001128'})],
  ]],
];
const fields=[
  ['页面配色',{primary:'主色',primaryHover:'主色悬停',accentSurface:'强调底色',background:'页面背景',surface:'卡片背景',text:'正文',muted:'次要文字',border:'分隔线'}],
  ['导航和按钮',{sidebar:'侧栏背景',navigationActive:'菜单选中背景',navigationText:'菜单选中文字',button:'主按钮背景',buttonText:'主按钮文字',quietButton:'次按钮背景',quietButtonText:'次按钮文字'}],
  ['任务状态',Object.fromEntries(taskStates.map(({color,short})=>[color,short]))],
];
module.exports={groups,fields};
