import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from "class-validator";
import { CreateUserDto } from "./create-user.dto";

export class UpdateUserDto {
    @IsNumber()
    id: number

    @IsBoolean()
    isGetPhone: boolean

  @IsString()
  @IsOptional()
  username: string;

  @IsString()
  @IsOptional()
  phone: string;

  @IsNumber()
  @IsOptional()
  @IsOptional()
  level?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  totalLink?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  maxPage?: number;

  @IsNotEmpty()
  @IsString()
  @IsOptional()
  password: string;
 }