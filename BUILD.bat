@echo off
setlocal enabledelayedexpansion
title Spark POS v2 - Builder
color 0A
cls

echo.
echo  =====================================================
echo    SPARK POS v2.0 - BUILD SYSTEM
echo  =====================================================
echo.

node --version >nul 2>&1
if errorlevel 1 (echo [ERROR] Node.js غير موجود! & pause & exit /b 1)
for /f "tokens=*" %%v in ('node --version') do echo [OK] Node.js: %%v

echo.
echo [1/3] تثبيت المكتبات...
call npm install --legacy-peer-deps
if errorlevel 1 (echo [ERROR] فشل التثبيت & pause & exit /b 1)
echo [OK] تم التثبيت

echo.
echo [2/3] بناء ملف الاعداد (.exe)...
call npm run build:installer
if errorlevel 1 (echo [ERROR] فشل البناء & pause & exit /b 1)

echo.
echo  =====================================================
echo    SUCCESS! Spark POS v2.0 جاهز
echo  =====================================================
echo.
echo  dist\Spark POS Setup 2.0.0.exe
echo.
if exist "dist\Spark POS Setup 2.0.0.exe" explorer dist
pause
